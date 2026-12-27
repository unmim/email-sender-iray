import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/services/db", () => ({
  applyProviderMessageOutcomeInternal: vi.fn(),
  createProviderEventInternal: vi.fn(),
  createSuppressionInternal: vi.fn(),
  incrementUsageInternal: vi.fn(),
  markProviderEventFanoutSentInternal: vi.fn(),
  markProviderEventStateAppliedInternal: vi.fn(),
  resolvePendingMessageDeliveryInternal: vi.fn(),
}));

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/provider-credentials", () => ({
  encryptCredentials: vi.fn(),
  decryptCredentials: vi.fn(),
}));

vi.mock("@/lib/webhooks/fan-out", () => ({
  buildOutboundPayload: vi.fn(),
  publishEmailEvent: vi.fn(),
}));

vi.mock("@/lib/providers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/providers")>();
  return {
    ...actual,
    getAdapter: vi.fn(actual.getAdapter),
  };
});

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    eq: vi.fn(),
    and: vi.fn(),
    inArray: vi.fn(),
  };
});

import { POST } from "@/app/api/webhooks/[slug]/[connectionId]/route";
import { getAdapter } from "@/lib/providers";
import { getDb } from "@/lib/db/db";
import { decryptCredentials } from "@/lib/provider-credentials";
import {
  applyProviderMessageOutcomeInternal,
  createProviderEventInternal,
  createSuppressionInternal,
  incrementUsageInternal,
  markProviderEventFanoutSentInternal,
  markProviderEventStateAppliedInternal,
  resolvePendingMessageDeliveryInternal,
} from "@/lib/services/db";
import { sendAttempts, emailMessages, emailProviders } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { signStandardWebhooks } from "@/lib/webhooks/standard-webhooks";
import { buildOutboundPayload, publishEmailEvent } from "@/lib/webhooks/fan-out";

const mockedGetDb = vi.mocked(getDb);
const mockedGetAdapter = vi.mocked(getAdapter);
const mockedDecrypt = vi.mocked(decryptCredentials);
const mockedCreateEvent = vi.mocked(createProviderEventInternal);
const mockedCreateSuppression = vi.mocked(createSuppressionInternal);
const mockedApplyOutcome = vi.mocked(applyProviderMessageOutcomeInternal);
const mockedMarkStateApplied = vi.mocked(markProviderEventStateAppliedInternal);
const mockedMarkFanoutSent = vi.mocked(markProviderEventFanoutSentInternal);
const mockedResolvePending = vi.mocked(resolvePendingMessageDeliveryInternal);
const mockedIncrementUsage = vi.mocked(incrementUsageInternal);
const mockedEq = vi.mocked(eq);
const mockedAnd = vi.mocked(and);
const mockedInArray = vi.mocked(inArray);
const mockedBuildPayload = vi.mocked(buildOutboundPayload);
const mockedPublish = vi.mocked(publishEmailEvent);

const actualProviders = await vi.importActual<typeof import("@/lib/providers")>("@/lib/providers");

const ATTEMPT = {
  emailMessageId: "msg_001",
  id: "attempt_001",
  providerMessageId: "56761188-7520-42d8-8898-ff6fc54ce618",
};
const MESSAGE = {
  id: "msg_001",
  organizationId: "org_001",
  status: "pending_reconciliation",
  isTest: false,
  totalCostMicros: "400",
};

const CLAIMED_EVENT = {
  id: "pe_001",
  emailMessageId: "msg_001",
  sendAttemptId: "attempt_001",
  eventType: "delivered" as const,
  rawPayload: null,
  occurredAt: "2026-09-18T10:30:00.000Z",
  recipient: "delivered@resend.dev",
  providerEventId: "",
  dedupeKey: "v1|attempt:attempt_001|type:delivered|recipient:delivered@resend.dev|at:2026-09-18",
  stateAppliedAt: null,
  fanoutSentAt: null,
  createdAt: "2026-09-18T10:30:00.000Z",
};
const CONNECTION = {
  id: "conn_001",
  encryptedWebhookSecret: "enc_webhook_blob",
  catalogSlug: "resend",
};
const SECRET = `whsec_${btoa("esiray-resend-test-secret")}`;
const BREVO_TOKEN = "esiray_brevo_webhook_token_abc123";
const SVIX_ID = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const CONNECTION_ID = "conn_001";

interface DbRows {
  connections?: unknown[];
  attempts?: unknown[];
  messages?: unknown[];
}

function makeDb(rows: DbRows): unknown {
  return {
    select: () => ({
      from: (table: unknown) => {
        const rowsFor = (): unknown[] => {
          if (table === emailProviders) return rows.connections ?? [];
          if (table === sendAttempts) return rows.attempts ?? [];
          if (table === emailMessages) return rows.messages ?? [];
          return [];
        };
        const where = () => {
          const promise = Promise.resolve(rowsFor());
          return Object.assign(promise, { limit: async () => rowsFor() });
        };
        return { where, innerJoin: () => ({ where }) };
      },
    }),
  };
}

function defaultDb(): unknown {
  return makeDb({
    connections: [CONNECTION],
    attempts: [ATTEMPT],
    messages: [MESSAGE],
  });
}

function routeContext(
  slug: string = "resend",
  connectionId: string = CONNECTION_ID,
): { params: Promise<{ slug: string; connectionId: string }> } {
  return { params: Promise.resolve({ slug, connectionId }) };
}

interface RequestOptions {
  signWith?: string;
  skipSignature?: boolean;
  timestamp?: string;
}

async function buildRawRequest(body: string, options: RequestOptions = {}): Promise<NextRequest> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };

  if (!options.skipSignature) {
    const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
    const signWith = options.signWith ?? SECRET;
    headers["svix-id"] = SVIX_ID;
    headers["svix-timestamp"] = timestamp;
    headers["svix-signature"] = await signStandardWebhooks(SVIX_ID, timestamp, body, signWith);
  }

  return new NextRequest(`http://localhost:3000/api/webhooks/resend/${CONNECTION_ID}`, {
    method: "POST",
    headers,
    body,
  });
}

function buildRequest(payload: unknown, options: RequestOptions = {}): Promise<NextRequest> {
  return buildRawRequest(JSON.stringify(payload), options);
}

function basePayload(type: string): Record<string, unknown> {
  return {
    type,
    created_at: "2026-09-18T10:30:00.000Z",
    data: {
      email_id: "56761188-7520-42d8-8898-ff6fc54ce618",
      from: "Acme <onboarding@resend.dev>",
      to: ["delivered@resend.dev"],
      subject: "hello world",
    },
  };
}

function brevoPayload(): Record<string, unknown> {
  return {
    event: "delivered",
    email: "delivered@brevo.dev",
    "message-id": "56761188-7520-42d8-8898-ff6fc54ce618",
    date: "2026-09-18T10:30:00.000Z",
  };
}

async function buildBrevoRequest(authHeader?: string): Promise<NextRequest> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (authHeader !== undefined) {
    headers["authorization"] = authHeader;
  }
  return new NextRequest(`http://localhost:3000/api/webhooks/brevo/${CONNECTION_ID}`, {
    method: "POST",
    headers,
    body: JSON.stringify(brevoPayload()),
  });
}

function installBrevoConnection(): void {
  mockedGetDb.mockReturnValue(
    makeDb({
      connections: [{ ...CONNECTION, catalogSlug: "brevo" }],
      attempts: [ATTEMPT],
      messages: [MESSAGE],
    }) as unknown as ReturnType<typeof getDb>,
  );
  mockedDecrypt.mockResolvedValue({ secret: BREVO_TOKEN });
}

interface CapturedWarnings {
  messages: string[];
  restore: () => void;
}

function captureWarnings(): CapturedWarnings {
  const messages: string[] = [];
  const spy = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    messages.push(args.map((arg) => String(arg)).join(" "));
  });
  return { messages, restore: () => spy.mockRestore() };
}

describe("POST /api/webhooks/[slug]/[connectionId]", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetAdapter.mockImplementation(actualProviders.getAdapter);
    mockedGetDb.mockReturnValue(defaultDb() as unknown as ReturnType<typeof getDb>);
    mockedDecrypt.mockResolvedValue({ secret: SECRET });
    mockedBuildPayload.mockImplementation(async (input) => ({
      id: "evt_outbound_001",
      type: input.eventType,
      createdAt: input.occurredAt,
      data: {
        organizationId: input.organizationId,
        emailMessageId: input.emailMessageId,
        sendAttemptId: input.sendAttemptId,
        provider: input.provider,
        providerMessageId: input.providerMessageId,
        recipient: input.recipient ?? "",
      },
    }));
    mockedPublish.mockResolvedValue(true);
    mockedResolvePending.mockResolvedValue(null);
    mockedCreateEvent.mockResolvedValue({ event: CLAIMED_EVENT, inserted: true });
    mockedMarkStateApplied.mockResolvedValue(undefined);
    mockedMarkFanoutSent.mockResolvedValue(undefined);
    mockedApplyOutcome.mockResolvedValue(null);
  });

  it("returns 404 for a provider slug without an adapter", async () => {
    const res = await POST(
      await buildRequest(basePayload("email.delivered")),
      routeContext("unknown-provider"),
    );

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Unknown provider" });
    expect(mockedDecrypt).not.toHaveBeenCalled();
  });

  it("returns 501 when the provider adapter has no verifyWebhook", async () => {
    mockedGetAdapter.mockReturnValueOnce({
      slug: "resend",
      displayName: "Resend",
      send: async () => ({ success: true }),
    });

    const res = await POST(
      await buildRequest(basePayload("email.delivered")),
      routeContext("smtp2go"),
    );

    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({
      error: "Webhook receiver not available for this provider",
    });
    expect(mockedDecrypt).not.toHaveBeenCalled();
  });

  it("returns 404 when the connection does not exist", async () => {
    mockedGetDb.mockReturnValue(
      makeDb({ attempts: [ATTEMPT], messages: [MESSAGE] }) as unknown as ReturnType<typeof getDb>,
    );

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "Webhook connection not found",
    });
    expect(mockedDecrypt).not.toHaveBeenCalled();
  });

  it("returns 404 when the URL slug does not match the connection's provider", async () => {
    mockedGetDb.mockReturnValue(
      makeDb({
        connections: [{ ...CONNECTION, catalogSlug: "smtp2go" }],
        attempts: [ATTEMPT],
        messages: [MESSAGE],
      }) as unknown as ReturnType<typeof getDb>,
    );

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "Webhook connection not found",
    });
    expect(mockedDecrypt).not.toHaveBeenCalled();
  });

  it("returns 500 when the connection has no webhook secret", async () => {
    mockedGetDb.mockReturnValue(
      makeDb({
        connections: [{ ...CONNECTION, encryptedWebhookSecret: null }],
        attempts: [ATTEMPT],
        messages: [MESSAGE],
      }) as unknown as ReturnType<typeof getDb>,
    );

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "Webhook secret not configured",
    });
    expect(mockedDecrypt).not.toHaveBeenCalled();
  });

  it("returns 500 when the stored webhook secret cannot be decrypted", async () => {
    mockedDecrypt.mockRejectedValue(new Error("bad key"));

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal server error" });
    expect(mockedDecrypt).toHaveBeenCalledWith("enc_webhook_blob");
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("returns 500 when the decrypted credentials contain no secret", async () => {
    mockedDecrypt.mockResolvedValue({});

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "Webhook secret not configured",
    });
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("returns 401 when svix headers are missing", async () => {
    const res = await POST(
      await buildRequest(basePayload("email.delivered"), {
        skipSignature: true,
      }),
      routeContext(),
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Invalid signature" });
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("returns 401 when signed with the wrong secret", async () => {
    const res = await POST(
      await buildRequest(basePayload("email.delivered"), {
        signWith: `whsec_${btoa("an-attacker-secret")}`,
      }),
      routeContext(),
    );

    expect(res.status).toBe(401);
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("returns 401 when the signature timestamp is stale", async () => {
    const stale = String(Math.floor(Date.now() / 1000) - 600);
    const res = await POST(
      await buildRequest(basePayload("email.delivered"), {
        timestamp: stale,
      }),
      routeContext(),
    );

    expect(res.status).toBe(401);
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("returns 400 for a signed payload that is not valid JSON", async () => {
    const res = await POST(await buildRawRequest("not valid json"), routeContext());

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON" });
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("records the event and updates message status on email.delivered", async () => {
    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });

    expect(mockedCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        emailMessageId: "msg_001",
        sendAttemptId: "attempt_001",
        eventType: "delivered",
        occurredAt: "2026-09-18T10:30:00.000Z",
      }),
    );
    expect(mockedApplyOutcome).toHaveBeenCalledWith("msg_001", "delivered", expect.any(String));
    expect(mockedCreateSuppression).not.toHaveBeenCalled();
    expect(mockedMarkStateApplied).toHaveBeenCalledWith("pe_001");
    expect(mockedMarkFanoutSent).toHaveBeenCalledWith("pe_001");
  });

  it("counts a webhook-confirmed delivery towards usage with the stored cost", async () => {
    mockedResolvePending.mockResolvedValue({ ...MESSAGE, status: "delivered" } as never);

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedResolvePending).toHaveBeenCalledWith("msg_001", "delivered", expect.any(String));
    expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 1);
  });

  it("counts one unit per recipient for a webhook-confirmed delivery", async () => {
    mockedResolvePending.mockResolvedValue({
      ...MESSAGE,
      status: "delivered",
      metadata: JSON.stringify({
        __esiray_delivery: { skipped_recipients: [], recipient_count: 3 },
      }),
    } as never);

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedIncrementUsage).toHaveBeenCalledWith("org_001", "400", 3);
  });

  it("does not count the delivery again when the message was already resolved", async () => {
    mockedResolvePending.mockResolvedValue(null);

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedIncrementUsage).not.toHaveBeenCalled();
    expect(mockedApplyOutcome).toHaveBeenCalledWith("msg_001", "delivered", expect.any(String));
  });

  it("does not count a test send towards usage", async () => {
    mockedResolvePending.mockResolvedValue({
      ...MESSAGE,
      status: "delivered",
      isTest: true,
    } as never);

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedIncrementUsage).not.toHaveBeenCalled();
  });

  it("publishes an outbound event with the matched message context", async () => {
    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedBuildPayload).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "delivered",
        occurredAt: "2026-09-18T10:30:00.000Z",
        organizationId: "org_001",
        emailMessageId: "msg_001",
        sendAttemptId: "attempt_001",
        provider: "resend",
        providerMessageId: "56761188-7520-42d8-8898-ff6fc54ce618",
      }),
    );
    expect(mockedPublish).toHaveBeenCalledWith({
      id: "evt_outbound_001",
      type: "delivered",
      createdAt: "2026-09-18T10:30:00.000Z",
      data: {
        organizationId: "org_001",
        emailMessageId: "msg_001",
        sendAttemptId: "attempt_001",
        provider: "resend",
        providerMessageId: "56761188-7520-42d8-8898-ff6fc54ce618",
        recipient: "delivered@resend.dev",
      },
    });
  });

  it("returns 500 for provider retry when outbound enqueue fails", async () => {
    mockedPublish.mockResolvedValue(false);

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "Event stored but fan-out unavailable",
    });
    expect(mockedPublish).toHaveBeenCalledTimes(1);
  });

  it("scopes the send attempt lookup to the webhook connection", async () => {
    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedInArray).toHaveBeenCalledWith(sendAttempts.providerMessageId, [
      "56761188-7520-42d8-8898-ff6fc54ce618",
      "<56761188-7520-42d8-8898-ff6fc54ce618>",
    ]);
    expect(mockedEq).toHaveBeenCalledWith(sendAttempts.emailProviderId, CONNECTION_ID);
    expect(mockedAnd).toHaveBeenCalledTimes(1);
  });

  it("auto-suppresses the recipient and updates status on email.bounced", async () => {
    const payload = basePayload("email.bounced");
    (payload.data as Record<string, unknown>).recipient = "bounced@resend.dev";

    const res = await POST(await buildRequest(payload), routeContext());

    expect(res.status).toBe(200);
    expect(mockedCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "bounced" }),
    );
    expect(mockedCreateSuppression).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        emailAddress: "bounced@resend.dev",
        reason: "bounced",
      }),
    );
    expect(mockedApplyOutcome).toHaveBeenCalledWith("msg_001", "bounced", expect.any(String));
  });

  it("falls back to data.to[0] when the bounced payload has no recipient field", async () => {
    const res = await POST(await buildRequest(basePayload("email.bounced")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedCreateSuppression).toHaveBeenCalledWith(
      expect.objectContaining({
        emailAddress: "delivered@resend.dev",
        reason: "bounced",
      }),
    );
  });

  it("auto-suppresses the recipient and marks message failed on email.complained", async () => {
    const res = await POST(await buildRequest(basePayload("email.complained")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "complained" }),
    );
    expect(mockedCreateSuppression).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        reason: "complained",
      }),
    );
    expect(mockedApplyOutcome).toHaveBeenCalledWith("msg_001", "failed", expect.any(String));
  });

  it("records the event without suppression or status change for email.opened", async () => {
    const res = await POST(await buildRequest(basePayload("email.opened")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "opened" }),
    );
    expect(mockedCreateSuppression).not.toHaveBeenCalled();
    expect(mockedApplyOutcome).not.toHaveBeenCalled();
  });

  it("records the event without suppression or status change for email.clicked", async () => {
    const res = await POST(await buildRequest(basePayload("email.clicked")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "clicked" }),
    );
    expect(mockedCreateSuppression).not.toHaveBeenCalled();
    expect(mockedApplyOutcome).not.toHaveBeenCalled();
  });

  it("acknowledges unknown event types without processing", async () => {
    const res = await POST(await buildRequest(basePayload("email.failed")), routeContext());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(mockedCreateEvent).not.toHaveBeenCalled();
    expect(mockedCreateSuppression).not.toHaveBeenCalled();
    expect(mockedApplyOutcome).not.toHaveBeenCalled();
  });

  it("reports a provider failure ESIray does not model without changing any message state", async () => {
    const warnings = captureWarnings();
    try {
      const res = await POST(await buildRequest(basePayload("email.failed")), routeContext());

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
      expect(mockedCreateEvent).not.toHaveBeenCalled();
      expect(mockedCreateSuppression).not.toHaveBeenCalled();
      expect(mockedApplyOutcome).not.toHaveBeenCalled();

      expect(warnings.messages).toHaveLength(1);
      expect(warnings.messages[0]).toContain("email.failed");
      expect(warnings.messages[0]).not.toContain("delivered@resend.dev");
      expect(warnings.messages[0]).not.toContain("56761188-7520-42d8-8898-ff6fc54ce618");
      expect(warnings.messages[0]).not.toContain("org_001");
    } finally {
      warnings.restore();
    }
  });

  it("reports an uncorrelated delivery outcome without changing any message state", async () => {
    mockedGetDb.mockReturnValue(
      makeDb({ connections: [CONNECTION] }) as unknown as ReturnType<typeof getDb>,
    );
    const warnings = captureWarnings();
    try {
      const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

      expect(res.status).toBe(200);
      expect(mockedCreateEvent).not.toHaveBeenCalled();
      expect(mockedApplyOutcome).not.toHaveBeenCalled();

      expect(warnings.messages).toHaveLength(1);
      expect(warnings.messages[0]).toContain("delivered x1");
      expect(warnings.messages[0]).not.toContain("delivered@resend.dev");
      expect(warnings.messages[0]).not.toContain("56761188-7520-42d8-8898-ff6fc54ce618");
    } finally {
      warnings.restore();
    }
  });

  it("does not report an uncorrelated engagement event", async () => {
    mockedGetDb.mockReturnValue(
      makeDb({ connections: [CONNECTION] }) as unknown as ReturnType<typeof getDb>,
    );
    const warnings = captureWarnings();
    try {
      const res = await POST(await buildRequest(basePayload("email.opened")), routeContext());

      expect(res.status).toBe(200);
      expect(mockedCreateEvent).not.toHaveBeenCalled();
      expect(warnings.messages).toEqual([]);
    } finally {
      warnings.restore();
    }
  });

  it("does not report a routine provider progress event", async () => {
    const warnings = captureWarnings();
    try {
      const res = await POST(await buildRequest(basePayload("email.sent")), routeContext());

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
      expect(mockedCreateEvent).not.toHaveBeenCalled();
      expect(warnings.messages).toEqual([]);
    } finally {
      warnings.restore();
    }
  });

  it("acknowledges payloads without email_id", async () => {
    const payload = basePayload("email.delivered");
    delete (payload.data as Record<string, unknown>).email_id;

    const res = await POST(await buildRequest(payload), routeContext());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("acknowledges events for unknown email ids without processing", async () => {
    mockedGetDb.mockReturnValue(
      makeDb({ connections: [CONNECTION] }) as unknown as ReturnType<typeof getDb>,
    );

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(mockedCreateEvent).not.toHaveBeenCalled();
  });

  it("skips suppression when the recipient is missing from a bounced payload", async () => {
    const payload = basePayload("email.bounced");
    delete (payload.data as Record<string, unknown>).to;

    const res = await POST(await buildRequest(payload), routeContext());

    expect(res.status).toBe(200);
    expect(mockedCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "bounced" }),
    );
    expect(mockedCreateSuppression).not.toHaveBeenCalled();
    expect(mockedApplyOutcome).toHaveBeenCalledWith("msg_001", "bounced", expect.any(String));
  });

  it("skips suppression when the message row no longer exists", async () => {
    mockedGetDb.mockReturnValue(
      makeDb({
        connections: [CONNECTION],
        attempts: [ATTEMPT],
        messages: [],
      }) as unknown as ReturnType<typeof getDb>,
    );

    const res = await POST(await buildRequest(basePayload("email.bounced")), routeContext());

    expect(res.status).toBe(200);
    expect(mockedCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "bounced" }),
    );
    expect(mockedCreateSuppression).not.toHaveBeenCalled();
    expect(mockedApplyOutcome).toHaveBeenCalledWith("msg_001", "bounced", expect.any(String));
    expect(mockedBuildPayload).not.toHaveBeenCalled();
    expect(mockedPublish).not.toHaveBeenCalled();
  });

  it("returns 500 on unexpected errors", async () => {
    mockedCreateEvent.mockRejectedValue(new Error("db down"));

    const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal server error" });
  });

  describe("replayed delivery", () => {
    it("changes nothing when the stored event was already fully processed", async () => {
      mockedCreateEvent.mockResolvedValue({
        event: {
          ...CLAIMED_EVENT,
          stateAppliedAt: "2026-09-18T10:30:01.000Z",
          fanoutSentAt: "2026-09-18T10:30:02.000Z",
        },
        inserted: false,
      });

      const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
      expect(mockedResolvePending).not.toHaveBeenCalled();
      expect(mockedApplyOutcome).not.toHaveBeenCalled();
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
      expect(mockedCreateSuppression).not.toHaveBeenCalled();
      expect(mockedBuildPayload).not.toHaveBeenCalled();
      expect(mockedPublish).not.toHaveBeenCalled();
      expect(mockedMarkStateApplied).not.toHaveBeenCalled();
      expect(mockedMarkFanoutSent).not.toHaveBeenCalled();
    });

    it("does not suppress a recipient twice when a bounced delivery is replayed", async () => {
      mockedCreateEvent.mockResolvedValue({
        event: {
          ...CLAIMED_EVENT,
          eventType: "bounced",
          stateAppliedAt: "2026-09-18T10:30:01.000Z",
          fanoutSentAt: "2026-09-18T10:30:02.000Z",
        },
        inserted: false,
      });
      const payload = basePayload("email.bounced");
      (payload.data as Record<string, unknown>).recipient = "bounced@resend.dev";

      const res = await POST(await buildRequest(payload), routeContext());

      expect(res.status).toBe(200);
      expect(mockedCreateSuppression).not.toHaveBeenCalled();
      expect(mockedApplyOutcome).not.toHaveBeenCalled();
      expect(mockedPublish).not.toHaveBeenCalled();
    });

    it("finishes only the fan-out when the state was already applied", async () => {
      mockedCreateEvent.mockResolvedValue({
        event: {
          ...CLAIMED_EVENT,
          stateAppliedAt: "2026-09-18T10:30:01.000Z",
          fanoutSentAt: null,
        },
        inserted: false,
      });

      const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

      expect(res.status).toBe(200);
      expect(mockedApplyOutcome).not.toHaveBeenCalled();
      expect(mockedIncrementUsage).not.toHaveBeenCalled();
      expect(mockedMarkStateApplied).not.toHaveBeenCalled();
      expect(mockedPublish).toHaveBeenCalledTimes(1);
      expect(mockedMarkFanoutSent).toHaveBeenCalledWith("pe_001");
    });

    it("re-applies the state when the fan-out was already sent", async () => {
      mockedCreateEvent.mockResolvedValue({
        event: {
          ...CLAIMED_EVENT,
          stateAppliedAt: null,
          fanoutSentAt: "2026-09-18T10:30:02.000Z",
        },
        inserted: false,
      });

      const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

      expect(res.status).toBe(200);
      expect(mockedApplyOutcome).toHaveBeenCalledTimes(1);
      expect(mockedMarkStateApplied).toHaveBeenCalledWith("pe_001");
      expect(mockedBuildPayload).not.toHaveBeenCalled();
      expect(mockedPublish).not.toHaveBeenCalled();
    });

    it("keeps the delivery acknowledged by the provider when the fan-out stays unavailable", async () => {
      mockedCreateEvent.mockResolvedValue({
        event: {
          ...CLAIMED_EVENT,
          stateAppliedAt: "2026-09-18T10:30:01.000Z",
          fanoutSentAt: null,
        },
        inserted: false,
      });
      mockedPublish.mockResolvedValue(false);

      const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

      expect(res.status).toBe(500);
      expect(mockedMarkFanoutSent).not.toHaveBeenCalled();
    });

    it("publishes the outbound event again when a pre-migration event is recorded a second time", async () => {
      mockedCreateEvent.mockResolvedValue({
        event: {
          ...CLAIMED_EVENT,
          id: "pe_legacy_replay",
          stateAppliedAt: null,
          fanoutSentAt: null,
        },
        inserted: true,
      });

      const res = await POST(await buildRequest(basePayload("email.delivered")), routeContext());

      expect(res.status).toBe(200);
      expect(mockedBuildPayload).toHaveBeenCalledTimes(1);
      expect(mockedPublish).toHaveBeenCalledTimes(1);
      expect(mockedMarkFanoutSent).toHaveBeenCalledWith("pe_legacy_replay");
    });
  });

  describe("Brevo bearer receiver", () => {
    beforeEach(() => {
      installBrevoConnection();
    });

    it("records the event when the Authorization bearer token matches", async () => {
      const res = await POST(
        await buildBrevoRequest(`Bearer ${BREVO_TOKEN}`),
        routeContext("brevo"),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
      expect(mockedDecrypt).toHaveBeenCalledWith("enc_webhook_blob");
      expect(mockedCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          emailMessageId: "msg_001",
          sendAttemptId: "attempt_001",
          eventType: "delivered",
          occurredAt: "2026-09-18T10:30:00.000Z",
        }),
      );
      expect(mockedApplyOutcome).toHaveBeenCalledWith("msg_001", "delivered", expect.any(String));
      expect(mockedBuildPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: "delivered",
          provider: "brevo",
          organizationId: "org_001",
        }),
      );
    });

    it("accepts extra whitespace around the bearer token", async () => {
      const res = await POST(
        await buildBrevoRequest(`Bearer   ${BREVO_TOKEN}`),
        routeContext("brevo"),
      );

      expect(res.status).toBe(200);
      expect(mockedCreateEvent).toHaveBeenCalledTimes(1);
    });

    it("returns 401 when the Authorization header is missing", async () => {
      const res = await POST(await buildBrevoRequest(), routeContext("brevo"));

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Invalid signature" });
      expect(mockedCreateEvent).not.toHaveBeenCalled();
    });

    it("returns 401 when the bearer token does not match", async () => {
      const res = await POST(
        await buildBrevoRequest("Bearer esiray_attacker_token_xyz"),
        routeContext("brevo"),
      );

      expect(res.status).toBe(401);
      expect(mockedCreateEvent).not.toHaveBeenCalled();
    });

    it("returns 401 for a non-bearer authorization scheme", async () => {
      const res = await POST(
        await buildBrevoRequest(`Basic ${BREVO_TOKEN}`),
        routeContext("brevo"),
      );

      expect(res.status).toBe(401);
      expect(mockedCreateEvent).not.toHaveBeenCalled();
    });
  });

  describe("batched provider receiver", () => {
    const MAILJET_TOKEN = "esiray_mailjet_webhook_token";
    const MAILJET_MESSAGE_ID = "19421777835146490";
    const MAILJET_ATTEMPT = {
      emailMessageId: "msg_001",
      id: "attempt_mailjet_001",
      providerMessageId: MAILJET_MESSAGE_ID,
    };

    function mailjetEvent(event: string): Record<string, unknown> {
      return {
        event,
        time: 1433333949,
        MessageID: MAILJET_MESSAGE_ID,
        email: "recipient@mailjet.com",
      };
    }

    async function buildMailjetRequest(events: unknown[]): Promise<NextRequest> {
      return new NextRequest(`http://localhost:3000/api/webhooks/mailjet/${CONNECTION_ID}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${MAILJET_TOKEN}`,
        },
        body: JSON.stringify(events),
      });
    }

    beforeEach(() => {
      mockedGetDb.mockReturnValue(
        makeDb({
          connections: [{ ...CONNECTION, catalogSlug: "mailjet" }],
          attempts: [MAILJET_ATTEMPT],
          messages: [MESSAGE],
        }) as unknown as ReturnType<typeof getDb>,
      );
      mockedDecrypt.mockResolvedValue({ secret: MAILJET_TOKEN });
    });

    it("records every event of a batch", async () => {
      const res = await POST(
        await buildMailjetRequest([mailjetEvent("sent"), mailjetEvent("open")]),
        routeContext("mailjet"),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
      expect(mockedCreateEvent).toHaveBeenCalledTimes(2);
      expect(mockedCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "delivered" }),
      );
      expect(mockedCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "opened" }),
      );
    });

    it("looks the send attempts of the whole batch up in one query", async () => {
      await POST(
        await buildMailjetRequest([mailjetEvent("sent"), mailjetEvent("open")]),
        routeContext("mailjet"),
      );

      const attemptLookups = mockedInArray.mock.calls.filter(
        (call) => call[0] === sendAttempts.providerMessageId,
      );

      expect(attemptLookups).toHaveLength(1);
      expect(attemptLookups[0]?.[1]).toEqual([MAILJET_MESSAGE_ID, `<${MAILJET_MESSAGE_ID}>`]);
    });

    it("keeps two recipients of the same event apart in the claim", async () => {
      const first = { ...mailjetEvent("sent"), email: "alice@example.com" };
      const second = { ...mailjetEvent("sent"), email: "bob@example.com" };

      const res = await POST(await buildMailjetRequest([first, second]), routeContext("mailjet"));

      expect(res.status).toBe(200);
      expect(mockedCreateEvent).toHaveBeenCalledTimes(2);
      expect(mockedCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: "delivered",
          recipient: "alice@example.com",
          occurredAt: "2015-06-03T12:19:09.000Z",
        }),
      );
      expect(mockedCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: "delivered",
          recipient: "bob@example.com",
          occurredAt: "2015-06-03T12:19:09.000Z",
        }),
      );
    });

    it("rejects a batch without the shared credential", async () => {
      const request = new NextRequest(
        `http://localhost:3000/api/webhooks/mailjet/${CONNECTION_ID}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify([mailjetEvent("sent")]),
        },
      );

      const res = await POST(request, routeContext("mailjet"));

      expect(res.status).toBe(401);
      expect(mockedCreateEvent).not.toHaveBeenCalled();
    });
  });
});
