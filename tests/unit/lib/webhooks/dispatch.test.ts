import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import {
  classifyDelivery,
  deliverWebhook,
  matchesSubscription,
  parseRetryAfterMs,
} from "@/lib/webhooks/dispatch";
import { encryptEndpointSecret, readEndpointSecret } from "@/lib/webhooks/endpoint-secrets";
import { verifyStandardWebhooks } from "@/lib/webhooks/standard-webhooks";
import { initEncryption } from "@/lib/encryption";

const TEST_KEY = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
const WRONG_KEY = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const LEGACY_SECRET = "f".repeat(64);
const WHSEC = `whsec_${btoa("outbound-dispatch-secret")}`;

function samplePayload() {
  return {
    id: "evt_001",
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
}

describe("matchesSubscription", () => {
  it("matches every event when the subscription list is empty", () => {
    expect(matchesSubscription([], "delivered")).toBe(true);
    expect(matchesSubscription([], "bounced")).toBe(true);
  });

  it("matches only listed event types", () => {
    expect(matchesSubscription(["delivered", "bounced"], "delivered")).toBe(true);
    expect(matchesSubscription(["bounced"], "delivered")).toBe(false);
  });
});

describe("parseRetryAfterMs", () => {
  it("parses delay-seconds", () => {
    expect(parseRetryAfterMs("30")).toBe(30_000);
  });

  it("parses an HTTP-date within the window", () => {
    const now = Date.parse("2026-09-24T10:00:00.000Z");
    const header = "Thu, 24 Sep 2026 10:00:45 GMT";
    expect(parseRetryAfterMs(header, now)).toBe(45_000);
  });

  it("returns null for missing, invalid, or past values", () => {
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs("")).toBeNull();
    expect(parseRetryAfterMs("soon")).toBeNull();
    expect(parseRetryAfterMs("Wed, 21 Oct 2015 07:28:00 GMT", Date.now())).toBeNull();
  });

  it("caps extremely large delays at four hours", () => {
    expect(parseRetryAfterMs("99999999")).toBe(4 * 60 * 60 * 1000);
  });
});

describe("classifyDelivery", () => {
  it("treats 2xx as delivered", () => {
    expect(classifyDelivery(200, null)).toEqual({ kind: "delivered" });
    expect(classifyDelivery(204, null)).toEqual({ kind: "delivered" });
  });

  it("treats 410 as disabled", () => {
    expect(classifyDelivery(410, null)).toEqual({ kind: "disabled" });
  });

  it("treats other statuses as retry with parsed Retry-After", () => {
    expect(classifyDelivery(500, null)).toEqual({
      kind: "retry",
      retryAfterMs: null,
    });
    expect(classifyDelivery(429, "10")).toEqual({
      kind: "retry",
      retryAfterMs: 10_000,
    });
  });
});

describe("readEndpointSecret", () => {
  beforeAll(() => {
    initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
  });

  afterAll(() => {
    initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
  });

  it("round-trips an encrypted secret", async () => {
    const stored = await encryptEndpointSecret(WHSEC);
    expect(stored).not.toBe(WHSEC);
    await expect(readEndpointSecret(stored)).resolves.toBe(WHSEC);
  });

  it("returns legacy plaintext secrets unchanged", async () => {
    await expect(readEndpointSecret(LEGACY_SECRET)).resolves.toBe(LEGACY_SECRET);
  });

  it("throws when an encrypted secret cannot be decrypted", async () => {
    const stored = await encryptEndpointSecret(WHSEC);
    initEncryption({ MASTER_ENCRYPTION_KEY: WRONG_KEY });
    await expect(readEndpointSecret(stored)).rejects.toThrow();
    initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
  });

  it("throws when the decrypted envelope has no secret", async () => {
    const stored = await encryptEndpointSecret("");
    await expect(readEndpointSecret(stored)).rejects.toThrow(/Encrypted webhook endpoint secret/);
  });
});

describe("deliverWebhook", () => {
  it("signs the payload with Standard Webhooks headers", async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 200 }));

    const result = await deliverWebhook({
      url: "https://hooks.example.com/hook",
      secret: WHSEC,
      payload: samplePayload(),
      fetchFn: fetchFn as unknown as typeof fetch,
      timestampSeconds: 1_790_000_000,
    });

    expect(result).toEqual({ status: 200, retryAfter: null });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://hooks.example.com/hook");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");

    const headers = init.headers as Record<string, string>;
    const body = String(init.body);
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["svix-id"]).toBe("evt_001");
    expect(headers["svix-timestamp"]).toBe("1790000000");

    await expect(
      verifyStandardWebhooks(
        body,
        {
          id: headers["svix-id"] ?? null,
          timestamp: headers["svix-timestamp"] ?? null,
          signature: headers["svix-signature"] ?? null,
        },
        WHSEC,
        { now: 1_790_000_000 * 1000 },
      ),
    ).resolves.toBe(true);
  });

  it("captures the Retry-After header from failed responses", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(null, {
          status: 429,
          headers: { "Retry-After": "45" },
        }),
    );

    const result = await deliverWebhook({
      url: "https://hooks.example.com/hook",
      secret: WHSEC,
      payload: samplePayload(),
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(result).toEqual({ status: 429, retryAfter: "45" });
  });

  it("propagates network failures for retry", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });

    await expect(
      deliverWebhook({
        url: "https://hooks.example.com/hook",
        secret: WHSEC,
        payload: samplePayload(),
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).rejects.toThrow("fetch failed");
  });
});
