import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { fakeStripeSecretKey } from "../../../../helpers/fake-keys";

vi.mock("@/lib/api-keys", () => ({
  verifyApiKey: vi.fn(),
  requireScope: vi.fn(),
}));

vi.mock("@/lib/services/db", () => ({
  createOrGetEmailMessageInternal: vi.fn(),
  fetchStoredSendOutcomeInternal: vi.fn(),
}));

vi.mock("@/lib/send-engine", () => ({
  processMessage: vi.fn(),
  providerLimitExhaustionCode: vi.fn(
    (messageStatus: string, failures: ReadonlyArray<{ errorCode: string }>): string | undefined => {
      if (messageStatus !== "all_providers_failed" || failures.length === 0) {
        return undefined;
      }
      return failures.every((failure) => failure.errorCode === "PROVIDER_LIMIT_REACHED")
        ? "PROVIDER_LIMIT_REACHED"
        : undefined;
    },
  ),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

import { POST } from "@/app/api/v1/send/route";
import { verifyApiKey, requireScope } from "@/lib/api-keys";
import { createOrGetEmailMessageInternal, fetchStoredSendOutcomeInternal } from "@/lib/services/db";
import { processMessage } from "@/lib/send-engine";
import { checkRateLimit } from "@/lib/rate-limit";
import { AuthenticationError, AuthorizationError } from "@/domain/errors";
import type { EmailMessage } from "@/lib/db/schema";

const mockedVerifyApiKey = vi.mocked(verifyApiKey);
const mockedRequireScope = vi.mocked(requireScope);
const mockedCreateOrGetMessage = vi.mocked(createOrGetEmailMessageInternal);
const mockedFetchStoredOutcome = vi.mocked(fetchStoredSendOutcomeInternal);
const mockedProcessMessage = vi.mocked(processMessage);
const mockedCheckRateLimit = vi.mocked(checkRateLimit);

const VERIFIED_KEY = {
  apiKeyId: "ak_test_001",
  organizationId: "org_test_001",
  scopes: ["send"],
};

const FAKE_MESSAGE: EmailMessage = {
  id: "msg_test_001",
  organizationId: "org_test_001",
  apiKeyId: "ak_test_001",
  idempotencyKey: null,
  fromAddress: "sender@esiray.test",
  replyToAddress: null,
  toAddresses: JSON.stringify(["recipient@example.com"]),
  subject: "Test",
  htmlBody: null,
  textBody: "Hello",
  tag: null,
  status: "queued",
  scheduledAt: null,
  scheduleId: null,
  isTest: false,
  emailProviderId: null,
  finalProviderId: null,
  attemptCount: 0,
  totalCostMicros: "0",
  metadata: "{}",
  createdAt: new Date().toISOString(),
  completedAt: null,
};

function buildRequest(
  body: string,
  authHeader = `Bearer ${fakeStripeSecretKey("v1")}`,
): NextRequest {
  return new NextRequest("http://localhost:3000/api/v1/send", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: authHeader,
    },
    body,
  });
}

describe("POST /api/v1/send", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedCheckRateLimit.mockResolvedValue({
      allowed: true,
      limit: 100,
      remaining: 99,
      retryAfterSeconds: 0,
    });
    mockedVerifyApiKey.mockResolvedValue(VERIFIED_KEY);
    mockedCreateOrGetMessage.mockResolvedValue({
      message: FAKE_MESSAGE,
      retry: false,
    });
    mockedProcessMessage.mockResolvedValue({
      status: "delivered",
      providerId: "ep_001",
      providerSlug: "resend",
      providerMessageId: "resend_msg_123",
      costMicros: "400",
      latencyMs: 250,
    });
  });

  it("rejects a malformed JSON body with 400", async () => {
    const req = buildRequest("not valid json");
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Invalid JSON body");
    expect(body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a JSON null body with 400 instead of failing as a server error", async () => {
    const req = buildRequest("null");
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Invalid JSON body");
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
  });

  it("rejects a JSON array body with 400", async () => {
    const req = buildRequest("[1,2,3]");
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Invalid JSON body");
    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
  });

  it("rejects an unknown field with 400 so a typo cannot be ignored", async () => {
    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
        replyTo: "support@example.com",
      }),
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Unsupported field: replyTo");
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
  });

  it("rejects an oversized multi-byte body with 413", async () => {
    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "é".repeat(600_000),
      }),
    );
    const res = await POST(req);
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body.error).toBe("Message body too large (max 1MB)");
    expect(body.code).toBe("PAYLOAD_TOO_LARGE");
    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
  });

  it("returns 401 with a machine-readable code when the API key is invalid", async () => {
    mockedVerifyApiKey.mockRejectedValue(new AuthenticationError("Invalid or revoked API key"));

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Invalid or revoked API key");
    expect(body.code).toBe("AUTHENTICATION_ERROR");
    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
  });

  it("returns 403 with a machine-readable code when the key lacks the send scope", async () => {
    mockedRequireScope.mockImplementation(() => {
      throw new AuthorizationError('API key missing required scope: "send"');
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe('API key missing required scope: "send"');
    expect(body.code).toBe("FORBIDDEN");
    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
  });

  it("rejects when required fields are missing", async () => {
    const req = buildRequest(JSON.stringify({ from: "a@b.com" }));
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("'to' field");
  });

  it("rejects a malformed reply_to address with 400", async () => {
    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Hello",
        html: "<h1>Hello</h1>",
        reply_to: "not-an-email",
      }),
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Invalid 'reply_to' email address");
  });

  it("rejects an oversized body with 413 before parsing", async () => {
    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Hello",
        html: "x".repeat(1_100_000),
      }),
    );
    const res = await POST(req);
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body.error).toBe("Message body too large (max 1MB)");
    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
  });

  it("sends a valid message and returns the delivery result", async () => {
    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        html: "<h1>Hello</h1>",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.id).toBe("msg_test_001");
    expect(body.status).toBe("delivered");
    expect(body.provider).toBe("resend");
    expect(body.provider_message_id).toBe("resend_msg_123");
    expect(body.cost_usd).toBe("0.000400");
    expect(body.latency_ms).toBe(250);
    expect(body.retry).toBe(false);
    expect(body.error).toBeUndefined();
    expect(body.failures).toBeUndefined();

    expect(mockedCreateOrGetMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_test_001",
        fromAddress: "sender@esiray.test",
        toAddresses: ["recipient@example.com"],
        subject: "Test",
        htmlBody: "<h1>Hello</h1>",
      }),
    );
    expect(mockedProcessMessage).toHaveBeenCalledWith("msg_test_001");
  });

  it("returns a null estimated cost when no estimate is known", async () => {
    mockedProcessMessage.mockResolvedValue({
      status: "delivered",
      providerId: "ep_001",
      providerSlug: "resend",
      providerMessageId: "resend_msg_123",
      costMicros: "0",
      latencyMs: 250,
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        html: "<h1>Hello</h1>",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.cost_usd).toBeNull();
  });

  it("propagates the api key when sending", async () => {
    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
      }),
    );

    await POST(req);
    expect(mockedVerifyApiKey).toHaveBeenCalledWith(`Bearer ${fakeStripeSecretKey("v1")}`);
    expect(mockedRequireScope).toHaveBeenCalledWith(VERIFIED_KEY, "send");
  });

  it("includes error and per-provider failure diagnostics when all providers fail", async () => {
    mockedProcessMessage.mockResolvedValue({
      status: "all_providers_failed",
      costMicros: "400",
      latencyMs: 712,
      error:
        "All providers failed — resend (Resend Prod): application_error — HTTP 401: Unauthenticated",
      failures: [
        {
          providerId: "ep_001",
          providerName: "Resend Prod",
          providerSlug: "resend",
          errorCode: "application_error",
          errorMessage: "HTTP 401: Unauthenticated",
        },
      ],
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("all_providers_failed");
    expect(body.error).toContain("HTTP 401: Unauthenticated");
    expect(body.failures).toHaveLength(1);
    expect(body.failures[0]).toMatchObject({
      provider: "resend",
      provider_id: "ep_001",
      provider_name: "Resend Prod",
      error_code: "application_error",
      error_message: "HTTP 401: Unauthenticated",
    });
  });

  it("returns 200 with the unknown-outcome status and diagnostics when the outcome is ambiguous", async () => {
    mockedProcessMessage.mockResolvedValue({
      status: "pending_reconciliation",
      costMicros: "400",
      latencyMs: 10_240,
      error:
        "Send outcome unknown — resend (Resend Prod): TIMEOUT — Request to Resend timed out after 10 seconds. The provider result could not be confirmed, so remaining providers were not attempted to avoid a possible duplicate delivery.",
      failures: [
        {
          providerId: "ep_001",
          providerName: "Resend Prod",
          providerSlug: "resend",
          errorCode: "TIMEOUT",
          errorMessage: "Request to Resend timed out after 10 seconds",
        },
      ],
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
        idempotency_key: "invoice-42-retry-1",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("pending_reconciliation");
    expect(body.error).toContain("Send outcome unknown");
    expect(body.failures).toHaveLength(1);
    expect(body.failures[0]).toMatchObject({
      provider: "resend",
      error_code: "TIMEOUT",
      error_message: "Request to Resend timed out after 10 seconds",
    });
    expect(mockedCreateOrGetMessage).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: "invoice-42-retry-1" }),
    );
  });

  it("replays the stored outcome without reprocessing on an idempotent retry", async () => {
    mockedCreateOrGetMessage.mockResolvedValue({
      message: FAKE_MESSAGE,
      retry: true,
    });
    mockedFetchStoredOutcome.mockResolvedValue({
      status: "delivered",
      providerSlug: "resend",
      providerName: "Resend Prod",
      providerMessageId: "resend_msg_123",
      costMicros: "400",
      latencyMs: 245,
      failures: [],
      skippedRecipients: [],
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
        idempotency_key: "invoice-42-retry-1",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.id).toBe("msg_test_001");
    expect(body.status).toBe("delivered");
    expect(body.retry).toBe(true);
    expect(body.provider).toBe("resend");
    expect(body.provider_message_id).toBe("resend_msg_123");
    expect(body.cost_usd).toBe("0.000400");
    expect(body.latency_ms).toBe(245);
    expect(body.error).toBeUndefined();
    expect(body.failures).toBeUndefined();
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("replays stored failure diagnostics on an idempotent retry of a failed send", async () => {
    mockedCreateOrGetMessage.mockResolvedValue({
      message: FAKE_MESSAGE,
      retry: true,
    });
    mockedFetchStoredOutcome.mockResolvedValue({
      status: "all_providers_failed",
      providerSlug: null,
      providerName: null,
      providerMessageId: null,
      costMicros: "400",
      latencyMs: 712,
      error:
        "Original send outcome — resend (Resend Prod): invalid_api_key — HTTP 403: The provided API key is invalid",
      failures: [
        {
          providerId: "ep_001",
          providerName: "Resend Prod",
          providerSlug: "resend",
          errorCode: "invalid_api_key",
          errorMessage: "HTTP 403: The provided API key is invalid",
        },
      ],
      skippedRecipients: [],
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
        idempotency_key: "invoice-42-retry-1",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("all_providers_failed");
    expect(body.retry).toBe(true);
    expect(body.error).toContain("Original send outcome");
    expect(body.failures).toHaveLength(1);
    expect(body.failures[0]).toMatchObject({
      provider: "resend",
      provider_id: "ep_001",
      provider_name: "Resend Prod",
      error_code: "invalid_api_key",
    });
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("returns 409 and sends nothing when the idempotency key is reused with a different payload", async () => {
    mockedCreateOrGetMessage.mockResolvedValue({
      message: FAKE_MESSAGE,
      retry: true,
    });
    mockedFetchStoredOutcome.mockResolvedValue({
      status: "delivered",
      providerSlug: "resend",
      providerName: "Resend Prod",
      providerMessageId: "resend_msg_123",
      costMicros: "400",
      latencyMs: 245,
      failures: [],
      skippedRecipients: [],
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["someone-else@example.com"],
        subject: "Test",
        text: "Hello",
        idempotency_key: "invoice-42-retry-1",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(409);

    const body = await res.json();
    expect(body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(body.error).toContain("idempotency_key");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(mockedFetchStoredOutcome).not.toHaveBeenCalled();
  });

  it("replays the provider-limit code on an idempotent retry", async () => {
    mockedCreateOrGetMessage.mockResolvedValue({
      message: FAKE_MESSAGE,
      retry: true,
    });
    mockedFetchStoredOutcome.mockResolvedValue({
      status: "all_providers_failed",
      providerSlug: null,
      providerName: null,
      providerMessageId: null,
      costMicros: "400",
      latencyMs: 712,
      error: "Original send outcome — resend (Resend Prod): PROVIDER_LIMIT_REACHED — limit",
      failures: [
        {
          providerId: "ep_001",
          providerName: "Resend Prod",
          providerSlug: "resend",
          errorCode: "PROVIDER_LIMIT_REACHED",
          errorMessage: "limit",
        },
      ],
      skippedRecipients: [],
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
        idempotency_key: "invoice-42-retry-1",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.code).toBe("provider_limit_reached");
    expect(body.failures).toHaveLength(1);
  });

  it("returns 429 with Retry-After when the per-key rate limit is exhausted", async () => {
    mockedCheckRateLimit.mockResolvedValue({
      allowed: false,
      limit: 100,
      remaining: 0,
      retryAfterSeconds: 30,
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(res.headers.get("x-ratelimit-limit")).toBe("100");
    expect(res.headers.get("x-ratelimit-remaining")).toBe("0");

    const body = await res.json();
    expect(body.error).toContain("Rate limit exceeded");
    expect(body.code).toBe("RATE_LIMITED");
    expect(body.retry_after_seconds).toBeGreaterThan(0);

    expect(mockedCreateOrGetMessage).not.toHaveBeenCalled();
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("includes the engine error even when no structured failures are present", async () => {
    mockedProcessMessage.mockResolvedValue({
      status: "failed",
      error: "Suppressed addresses: blocked@example.com",
    });

    const req = buildRequest(
      JSON.stringify({
        from: "sender@esiray.test",
        to: ["recipient@example.com"],
        subject: "Test",
        text: "Hello",
      }),
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("failed");
    expect(body.error).toBe("Suppressed addresses: blocked@example.com");
    expect(body.failures).toBeUndefined();
  });
});
