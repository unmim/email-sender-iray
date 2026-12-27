import { describe, it, expect, vi, beforeEach } from "vitest";
import { PostmarkAdapter } from "@/lib/providers/postmark";

const adapter = new PostmarkAdapter();

const CREDENTIALS = { server_token: "POSTMARK_API_TEST" };

const BASE_PARAMS = {
  from: "Acme <onboarding@acme.dev>",
  to: ["recipient@example.com", "other@example.com"],
  subject: "hello world",
  htmlBody: "<p>it works!</p>",
};

function okResponse(body: unknown): {
  ok: boolean;
  status: number;
  statusText: string;
  json: () => Promise<unknown>;
} {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    json: () => Promise.resolve(body),
  };
}

function errorResponse(status: number, body: unknown, statusText = "") {
  return {
    ok: false,
    status,
    statusText,
    json: () => Promise.resolve(body),
  };
}

function successBody() {
  return {
    To: "recipient@example.com",
    MessageID: "b7bc2f4a-e38e-4336-af7d-e6c392c2f817",
    ErrorCode: 0,
    Message: "OK",
  };
}

describe("PostmarkAdapter", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  describe("send", () => {
    it("returns CREDENTIALS_MISSING without calling fetch when server_token is absent", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, {});

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("CREDENTIALS_MISSING");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs to the email endpoint with the server token header", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.postmarkapp.com/email");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers["X-Postmark-Server-Token"]).toBe("POSTMARK_API_TEST");
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("sends comma-joined recipients, bodies and ReplyTo in the request", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        {
          ...BASE_PARAMS,
          textBody: "plain text",
          replyTo: "support@acme.dev",
        },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        From: "Acme <onboarding@acme.dev>",
        To: "recipient@example.com,other@example.com",
        Subject: "hello world",
        HtmlBody: "<p>it works!</p>",
        TextBody: "plain text",
        ReplyTo: "support@acme.dev",
      });
    });

    it("returns success with providerMessageId from MessageID", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse(successBody())));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "b7bc2f4a-e38e-4336-af7d-e6c392c2f817",
        costMicros: "1250",
      });
    });

    it("fails with POSTMARK_* when ErrorCode is non-zero inside a 200 body", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          okResponse({
            To: "receiver@example.com",
            MessageID: "",
            ErrorCode: 300,
            Message: "Invalid email address",
          }),
        ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("POSTMARK_300");
      expect(result.errorMessage).toBe("Invalid email address");
    });

    it("maps HTTP errors to HTTP_* codes with the Postmark message", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            errorResponse(
              422,
              { ErrorCode: 422, Message: "Validation failed" },
              "Unprocessable Entity",
            ),
          ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_422");
      expect(result.errorMessage).toBe("HTTP 422: Validation failed");
    });

    it("returns INVALID_RESPONSE when MessageID is missing", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(okResponse({ ErrorCode: 0, Message: "OK" })),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("INVALID_RESPONSE");
    });

    it("returns TIMEOUT when the request is aborted", async () => {
      const abortError = new Error("aborted");
      abortError.name = "AbortError";
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abortError));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("TIMEOUT");
    });

    it("returns REQUEST_FAILED on network errors", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("boom")));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("REQUEST_FAILED");
    });
  });

  describe("webhook receiver", () => {
    function webhookRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        RecordType: "Delivery",
        MessageID: "883953f4-6105-42a2-a16a-77a8eac79483",
        Recipient: "margareth@nasa.com",
        DeliveredAt: "2026-11-05T16:33:54.9070259Z",
        ...overrides,
      };
    }

    it("normalizes a delivery record", () => {
      const normalized = adapter.normalizeWebhookEvent(webhookRecord());

      expect(normalized?.eventType).toBe("delivered");
      expect(normalized?.providerMessageId).toBe("883953f4-6105-42a2-a16a-77a8eac79483");
      expect(normalized?.recipient).toBe("margareth@nasa.com");
      expect(normalized?.occurredAt).toBe("2026-11-05T16:33:54.907Z");
    });

    it("normalizes a hard bounce with the recipient in the Email field", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookRecord({
          RecordType: "Bounce",
          Type: "HardBounce",
          TypeCode: 1,
          Email: "bounced@nasa.com",
          BouncedAt: "2026-11-05T16:33:54.9070259Z",
        }),
      );

      expect(normalized?.eventType).toBe("bounced");
      expect(normalized?.recipient).toBe("bounced@nasa.com");
    });

    it("ignores a soft bounce because it is not terminal", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookRecord({
          RecordType: "Bounce",
          Type: "SoftBounce",
          TypeCode: 4096,
          Inactive: false,
        }),
      );

      expect(normalized).toBeNull();
    });

    it("normalizes a spam complaint", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookRecord({ RecordType: "SpamComplaint", Email: "complainer@nasa.com" }),
      );

      expect(normalized?.eventType).toBe("complained");
      expect(normalized?.recipient).toBe("complainer@nasa.com");
    });

    it("normalizes an open record", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookRecord({ RecordType: "Open", ReceivedAt: "2026-11-05T16:33:54.9070259Z" }),
      );

      expect(normalized?.eventType).toBe("opened");
    });

    it("normalizes a click record", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookRecord({ RecordType: "Click", ReceivedAt: "2026-11-05T16:33:54.9070259Z" }),
      );

      expect(normalized?.eventType).toBe("clicked");
    });

    it("normalizes a suppression change as an unsubscribe", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookRecord({ RecordType: "SubscriptionChange", SuppressSending: true }),
      );

      expect(normalized?.eventType).toBe("unsubscribed");
    });

    it("ignores a reactivation", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookRecord({ RecordType: "SubscriptionChange", SuppressSending: false }),
      );

      expect(normalized).toBeNull();
    });

    it("ignores an unknown record type", () => {
      expect(adapter.normalizeWebhookEvent(webhookRecord({ RecordType: "Unknown" }))).toBeNull();
    });

    it("verifies a basic credential", async () => {
      const headers = new Headers({ authorization: `Basic ${btoa("user:pass-123")}` });

      await expect(adapter.verifyWebhook("{}", headers, "pass-123")).resolves.toBe(true);
    });
  });
});
