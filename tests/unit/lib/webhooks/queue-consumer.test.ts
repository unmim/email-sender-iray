import { describe, it, expect, vi, beforeEach } from "vitest";
import type { D1Db } from "@/lib/db/d1-client";
import { initEncryption } from "@/lib/encryption";
import {
  DiscardMessageError,
  MAX_DELIVERY_ATTEMPTS,
  RetryDeliveryLater,
  handleDeliveryMessage,
  handleFanoutMessage,
  nextDeliveryDelaySeconds,
} from "@/lib/webhooks/queue-consumer";
import { encryptEndpointSecret } from "@/lib/webhooks/endpoint-secrets";
import { verifyStandardWebhooks } from "@/lib/webhooks/standard-webhooks";
import type { DispatchEndpoint, OutboundWebhookEvent } from "@/lib/webhooks/dispatch";
import { argsFor, mockDb } from "../../actions/_db-mock";

const TEST_KEY = `ab`.repeat(32);

const PUBLIC_IPV4 = "203.0.113.10";

const PAYLOAD: OutboundWebhookEvent = {
  id: "evt_outbound_001",
  type: "delivered",
  createdAt: "2026-09-24T10:30:00.000Z",
  data: {
    organizationId: "org_001",
    emailMessageId: "msg_001",
    sendAttemptId: "attempt_001",
    provider: "resend",
    providerMessageId: "pm_001",
    recipient: "user@example.com",
  },
};

function endpoint(overrides: Partial<DispatchEndpoint> = {}): DispatchEndpoint {
  return {
    id: "ep_001",
    url: "https://customer.example.com/hook",
    secret: "customerhooksecret",
    subscribedEvents: ["delivered"],
    previousSecret: null,
    previousSecretExpiresAt: null,
    ...overrides,
  };
}

function endpointRow(entry: DispatchEndpoint): Record<string, unknown> {
  return {
    id: entry.id,
    url: entry.url,
    secret: entry.secret,
    previousSecret: entry.previousSecret,
    previousSecretExpiresAt: entry.previousSecretExpiresAt,
    subscribedEvents: JSON.stringify(entry.subscribedEvents),
  };
}

function dnsAnswer(type: "A" | "AAAA", addresses: string[]): Response {
  return Response.json({
    Status: 0,
    Answer: addresses.map((data) => ({ type: type === "A" ? 1 : 28, data })),
  });
}

interface FetchStubOptions {
  webhook?: (url: string, init: RequestInit) => Response | Promise<Response>;
  addresses?: string[];
  dohFails?: boolean;
}

function stubFetch(options: FetchStubOptions = {}) {
  const webhookCalls: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input);
    if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
      if (options.dohFails) throw new TypeError("dns unavailable");
      const type = new URL(url).searchParams.get("type") === "AAAA" ? "AAAA" : "A";
      const addresses = (options.addresses ?? [PUBLIC_IPV4]).filter((address) =>
        type === "AAAA" ? address.includes(":") : !address.includes(":"),
      );
      return dnsAnswer(type, addresses);
    }
    webhookCalls.push({ url, init: init ?? {} });
    if (options.webhook) return options.webhook(url, init ?? {});
    return new Response(null, { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, webhookCalls };
}

function logRows(mock: ReturnType<typeof mockDb>): Array<Record<string, unknown>> {
  return argsFor(mock.history, "values").map((args) => args[0] as Record<string, unknown>);
}

function signatureHeader(init: RequestInit): string {
  const headers = new Headers(init.headers as HeadersInit);
  return headers.get("svix-signature") ?? "";
}

function webhookHeaders(init: RequestInit) {
  const headers = new Headers(init.headers as HeadersInit);
  return {
    id: headers.get("svix-id"),
    timestamp: headers.get("svix-timestamp"),
    signature: headers.get("svix-signature"),
  };
}

describe("nextDeliveryDelaySeconds", () => {
  it("honors Retry-After over the backoff schedule", () => {
    expect(nextDeliveryDelaySeconds(1, 120_000)).toBe(120);
    expect(nextDeliveryDelaySeconds(4, 30_000)).toBe(30);
  });

  it("rounds fractional Retry-After values up to whole seconds", () => {
    expect(nextDeliveryDelaySeconds(1, 1500)).toBe(2);
  });

  it("follows the Svix-like backoff schedule by attempt", () => {
    expect(nextDeliveryDelaySeconds(1, null)).toBe(300);
    expect(nextDeliveryDelaySeconds(2, null)).toBe(1800);
    expect(nextDeliveryDelaySeconds(3, null)).toBe(7200);
    expect(nextDeliveryDelaySeconds(4, null)).toBe(18000);
    expect(nextDeliveryDelaySeconds(5, null)).toBe(43200);
  });

  it("clamps attempts outside the schedule to the nearest delay", () => {
    expect(nextDeliveryDelaySeconds(0, null)).toBe(300);
    expect(nextDeliveryDelaySeconds(6, null)).toBe(43200);
    expect(nextDeliveryDelaySeconds(99, null)).toBe(43200);
  });

  it("allows six delivery attempts in total", () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBe(6);
  });
});

describe("handleFanoutMessage", () => {
  it("throws DiscardMessageError for malformed bodies", async () => {
    const mock = mockDb({ selectRows: [[]] });
    const send = vi.fn();

    await expect(
      handleFanoutMessage(mock.db as unknown as D1Db, { send }, null),
    ).rejects.toBeInstanceOf(DiscardMessageError);
    await expect(
      handleFanoutMessage(mock.db as unknown as D1Db, { send }, {}),
    ).rejects.toBeInstanceOf(DiscardMessageError);
    await expect(
      handleFanoutMessage(mock.db as unknown as D1Db, { send }, { payload: {} }),
    ).rejects.toBeInstanceOf(DiscardMessageError);
    expect(send).not.toHaveBeenCalled();
  });

  it("returns zero without sending when the org has no active endpoints", async () => {
    const mock = mockDb({ selectRows: [[]] });
    const send = vi.fn();

    const enqueued = await handleFanoutMessage(
      mock.db as unknown as D1Db,
      { send },
      { payload: PAYLOAD },
    );

    expect(enqueued).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("enqueues one delivery message per subscribed endpoint with its secret lifecycle", async () => {
    const matched = endpoint({ id: "ep_match" });
    const unmatched = endpoint({
      id: "ep_skip",
      subscribedEvents: ["bounced"],
    });
    const mock = mockDb({
      selectRows: [[endpointRow(matched), endpointRow(unmatched)]],
    });
    const send = vi.fn().mockResolvedValue(undefined);

    const enqueued = await handleFanoutMessage(
      mock.db as unknown as D1Db,
      { send },
      { payload: PAYLOAD },
    );

    expect(enqueued).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ endpoint: matched, payload: PAYLOAD });
  });

  it("propagates queue send failures so the fan-out message is retried", async () => {
    const mock = mockDb({ selectRows: [[endpointRow(endpoint())]] });
    const send = vi.fn().mockRejectedValue(new Error("queue down"));

    await expect(
      handleFanoutMessage(mock.db as unknown as D1Db, { send }, { payload: PAYLOAD }),
    ).rejects.toThrow("queue down");
  });
});

describe("handleDeliveryMessage", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("throws DiscardMessageError for malformed bodies", async () => {
    const mock = mockDb();

    await expect(handleDeliveryMessage(mock.db as unknown as D1Db, null, 1)).rejects.toBeInstanceOf(
      DiscardMessageError,
    );
    await expect(
      handleDeliveryMessage(mock.db as unknown as D1Db, { endpoint: endpoint() }, 1),
    ).rejects.toBeInstanceOf(DiscardMessageError);
  });

  it("skips without delivering when the subscription no longer matches", async () => {
    const { webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint({ subscribedEvents: ["bounced"] }), payload: PAYLOAD },
      1,
    );

    expect(result).toBe("skipped");
    expect(webhookCalls).toHaveLength(0);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "skipped", error: "subscription_mismatch" }),
    ]);
  });

  it("skips a delivery whose endpoint was deleted after fan-out", async () => {
    const { webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      1,
    );

    expect(result).toBe("skipped");
    expect(webhookCalls).toHaveLength(0);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "skipped", error: "endpoint_deleted" }),
    ]);
  });

  it("skips a delivery whose endpoint was deactivated after fan-out", async () => {
    const { webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[{ isActive: false }]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      1,
    );

    expect(result).toBe("skipped");
    expect(webhookCalls).toHaveLength(0);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "skipped", error: "endpoint_inactive" }),
    ]);
  });

  it("delivers to the snapshotted URL even when the endpoint URL changed after fan-out", async () => {
    const { webhookCalls } = stubFetch();
    const mock = mockDb({
      selectRows: [[{ isActive: true, url: "https://new.example.com/hook" }]],
    });
    const snapshotted = endpoint({ url: "https://snapshot.example.com/hook" });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: snapshotted, payload: PAYLOAD },
      1,
    );

    expect(result).toBe("delivered");
    expect(webhookCalls).toHaveLength(1);
    expect(webhookCalls[0]?.url).toBe("https://snapshot.example.com/hook");
  });

  it("skips a literal private URL without delivering", async () => {
    const { fetchMock, webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      {
        endpoint: endpoint({ url: "https://10.0.0.5/hook" }),
        payload: PAYLOAD,
      },
      1,
    );

    expect(result).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(webhookCalls).toHaveLength(0);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "skipped", error: "invalid_url" }),
    ]);
  });

  it("skips a hostname that resolves to a private address", async () => {
    const { webhookCalls } = stubFetch({ addresses: [PUBLIC_IPV4, "10.0.0.5"] });
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      1,
    );

    expect(result).toBe("skipped");
    expect(webhookCalls).toHaveLength(0);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "skipped", error: "invalid_url" }),
    ]);
  });

  it("retries when the hostname cannot be resolved", async () => {
    stubFetch({ dohFails: true });
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const error = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      2,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RetryDeliveryLater);
    expect((error as RetryDeliveryLater).delaySeconds).toBe(1800);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "retried", error: "unresolvable_url" }),
    ]);
  });

  it("delivers signed payloads with a plaintext secret and records one attempt row", async () => {
    const { webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      1,
    );

    expect(result).toBe("delivered");
    expect(webhookCalls).toHaveLength(1);
    const call = webhookCalls[0];
    expect(call).toBeDefined();
    const headers = new Headers(call?.init.headers as HeadersInit);
    expect(headers.get("svix-id")).toBe("evt_outbound_001");
    expect(signatureHeader(call?.init ?? {})).toMatch(/^v1,/);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "delivered", statusCode: 200, error: null }),
    ]);
  });

  it("decrypts encrypted endpoint secrets with the real crypto stack", async () => {
    initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
    const encrypted = await encryptEndpointSecret("customersigningsecret123");
    const { webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint({ secret: encrypted }), payload: PAYLOAD },
      1,
    );

    expect(result).toBe("delivered");
    expect(webhookCalls).toHaveLength(1);
  });

  it("signs with both secrets during the rotation grace window", async () => {
    const { webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });
    const current = `whsec_${btoa("current-signing-secret")}`;
    const previous = `whsec_${btoa("previous-signing-secret")}`;

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      {
        endpoint: endpoint({
          secret: current,
          previousSecret: previous,
          previousSecretExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
        payload: PAYLOAD,
      },
      1,
    );

    expect(result).toBe("delivered");
    const call = webhookCalls[0];
    expect(call).toBeDefined();
    const signature = signatureHeader(call?.init ?? {});
    expect(signature.split(" ")).toHaveLength(2);
    const body = String(call?.init.body ?? "");
    const headers = webhookHeaders(call?.init ?? {});
    await expect(verifyStandardWebhooks(body, headers, current)).resolves.toBe(true);
    await expect(verifyStandardWebhooks(body, headers, previous)).resolves.toBe(true);
  });

  it("stops signing with the previous secret after the grace window expires", async () => {
    const { webhookCalls } = stubFetch();
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });
    const current = `whsec_${btoa("current-signing-secret")}`;
    const previous = `whsec_${btoa("previous-signing-secret")}`;

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      {
        endpoint: endpoint({
          secret: current,
          previousSecret: previous,
          previousSecretExpiresAt: "2020-01-01T00:00:00.000Z",
        }),
        payload: PAYLOAD,
      },
      1,
    );

    expect(result).toBe("delivered");
    const call = webhookCalls[0];
    expect(call).toBeDefined();
    expect(signatureHeader(call?.init ?? {}).split(" ")).toHaveLength(1);
    const body = String(call?.init.body ?? "");
    const headers = webhookHeaders(call?.init ?? {});
    await expect(verifyStandardWebhooks(body, headers, current)).resolves.toBe(true);
    await expect(verifyStandardWebhooks(body, headers, previous)).resolves.toBe(false);
  });

  it("disables the endpoint on 410 Gone and logs the attempt", async () => {
    stubFetch({ webhook: () => new Response(null, { status: 410 }) });
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const result = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      1,
    );

    expect(result).toBe("disabled");
    const sets = argsFor(mock.history, "set");
    expect(sets).toHaveLength(1);
    expect(sets[0]?.[0]).toMatchObject({ isActive: false });
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "disabled", statusCode: 410 }),
    ]);
  });

  it("schedules a retry with schedule delay on 500 and logs it", async () => {
    stubFetch({ webhook: () => new Response(null, { status: 500 }) });
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const error = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      1,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RetryDeliveryLater);
    expect((error as RetryDeliveryLater).delaySeconds).toBe(300);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "retried", statusCode: 500 }),
    ]);
  });

  it("prefers Retry-After over the schedule on 429", async () => {
    stubFetch({
      webhook: () => new Response(null, { status: 429, headers: { "retry-after": "120" } }),
    });
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const error = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      4,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RetryDeliveryLater);
    expect((error as RetryDeliveryLater).delaySeconds).toBe(120);
  });

  it("escalates the schedule delay on later attempts", async () => {
    stubFetch({ webhook: () => new Response(null, { status: 503 }) });
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const error = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      3,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RetryDeliveryLater);
    expect((error as RetryDeliveryLater).delaySeconds).toBe(7200);
  });

  it("schedules a retry when the endpoint is unreachable and logs a network error", async () => {
    stubFetch({
      webhook: () => {
        throw new TypeError("network down");
      },
    });
    const mock = mockDb({ selectRows: [[{ isActive: true }]] });

    const error = await handleDeliveryMessage(
      mock.db as unknown as D1Db,
      { endpoint: endpoint(), payload: PAYLOAD },
      2,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RetryDeliveryLater);
    expect((error as RetryDeliveryLater).delaySeconds).toBe(1800);
    expect(logRows(mock)).toEqual([
      expect.objectContaining({ outcome: "retried", error: "network_error" }),
    ]);
  });
});
