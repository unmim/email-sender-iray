import { describe, it, expect, vi, beforeEach } from "vitest";
import { SparkPostAdapter } from "@/lib/providers/sparkpost";

const adapter = new SparkPostAdapter();

const CREDENTIALS = { api_key: "SPARKPOST_API_KEY" };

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
    results: {
      total_rejected_recipients: 0,
      total_accepted_recipients: 2,
      id: "11668787484950529",
    },
  };
}

describe("SparkPostAdapter", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  describe("send", () => {
    it("returns CREDENTIALS_MISSING without calling fetch when api_key is absent", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, {});

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("CREDENTIALS_MISSING");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs recipients and content with the raw-key Authorization header", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.sparkpost.com/api/v1/transmissions");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe("SPARKPOST_API_KEY");
      expect(headers["Content-Type"]).toBe("application/json");

      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        recipients: [
          { address: { email: "recipient@example.com" } },
          { address: { email: "other@example.com" } },
        ],
        content: {
          from: { name: "Acme", email: "onboarding@acme.dev" },
          subject: "hello world",
          html: "<p>it works!</p>",
        },
      });
    });

    it("sends a bare email string as from when no display name is present", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, from: "onboarding@acme.dev" }, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.content.from).toBe("onboarding@acme.dev");
    });

    it("sends text and reply_to when provided", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        { ...BASE_PARAMS, textBody: "plain", replyTo: "support@acme.dev" },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.content.text).toBe("plain");
      expect(body.content.reply_to).toBe("support@acme.dev");
    });

    it("returns success with providerMessageId from results.id", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse(successBody())));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "11668787484950529",
        costMicros: "900",
      });
    });

    it("fails when the transmission accepts zero recipients", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          okResponse({
            results: {
              total_rejected_recipients: 2,
              total_accepted_recipients: 0,
              id: "11668787484950529",
            },
          }),
        ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("ALL_RECIPIENTS_REJECTED");
    });

    it("succeeds without a providerMessageId when recipients were accepted but the id is missing", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          okResponse({
            results: {
              total_rejected_recipients: 0,
              total_accepted_recipients: 2,
            },
          }),
        ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(true);
      expect(result.providerMessageId).toBeUndefined();
    });

    it("returns REQUEST_FAILED when a 2xx response body cannot be parsed", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          statusText: "OK",
          json: () => Promise.reject(new SyntaxError("Unexpected token in JSON")),
        }),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("REQUEST_FAILED");
    });

    it("succeeds on validation-error statuses when recipients were accepted", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: false,
          status: 422,
          statusText: "Unprocessable Entity",
          json: () =>
            Promise.resolve({
              errors: [{ message: "created with validation errors", code: "2000" }],
              results: {
                total_rejected_recipients: 1,
                total_accepted_recipients: 1,
                id: "11668787484950530",
              },
            }),
        }),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "11668787484950530",
      });
    });

    it("maps error bodies to HTTP_* codes with joined messages", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            errorResponse(
              403,
              { errors: [{ message: "Invalid API key", code: "1902" }] },
              "Forbidden",
            ),
          ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_403");
      expect(result.errorMessage).toBe("HTTP 403: Invalid API key");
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
    function msysWebhookEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        msys: {
          message_event: {
            bounce_class: "1",
            event_id: "92356927693813856",
            message_id: "000443ee14578172be22",
            rcpt_to: "recipient@example.com",
            raw_rcpt_to: "recipient@example.com",
            timestamp: "1460989507",
            transmission_id: "11668787484950529",
            type: "delivery",
            ...overrides,
          },
        },
      };
    }

    it("normalizes a legacy delivery batch", () => {
      const normalized = adapter.normalizeWebhookEvents(JSON.stringify([msysWebhookEvent()]))[0];

      expect(normalized?.eventType).toBe("delivered");
      expect(normalized?.providerMessageId).toBe("11668787484950529");
      expect(normalized?.recipient).toBe("recipient@example.com");
      expect(normalized?.occurredAt).toBe("2016-04-18T14:25:07.000Z");
    });

    it("normalizes a legacy bounce", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([msysWebhookEvent({ type: "bounce" })]),
      )[0];

      expect(normalized?.eventType).toBe("bounced");
    });

    it("ignores a legacy delay because it is temporary", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify([msysWebhookEvent({ type: "delay" })]),
      );

      expect(events).toEqual([]);
    });

    it("normalizes a legacy spam complaint", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([msysWebhookEvent({ type: "spam_complaint" })]),
      )[0];

      expect(normalized?.eventType).toBe("complained");
    });

    it("normalizes a legacy unsubscribe", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([
          {
            msys: {
              unsubscribe_event: {
                event_id: "92356927693813856",
                message_id: "000443ee14578172be22",
                raw_rcpt_to: "recipient@example.com",
                timestamp: "1460989507",
                type: "list_unsubscribe",
              },
            },
          },
        ]),
      )[0];

      expect(normalized?.eventType).toBe("unsubscribed");
      expect(normalized?.recipient).toBe("recipient@example.com");
    });

    it("offers the per-message id as an alternative id", () => {
      const normalized = adapter.normalizeWebhookEvents(JSON.stringify([msysWebhookEvent()]))[0];

      expect(normalized?.providerMessageIds).toEqual(["11668787484950529", "000443ee14578172be22"]);
    });

    it("normalizes a current Standard Webhooks event", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([
          {
            type: "email.delivered",
            timestamp: "2026-07-23T14:51:47.107Z",
            data: { email_id: "em_01ky7", recipient: "delivered@messagebird.dev" },
          },
        ]),
      )[0];

      expect(normalized?.eventType).toBe("delivered");
      expect(normalized?.providerMessageId).toBe("em_01ky7");
      expect(normalized?.recipient).toBe("delivered@messagebird.dev");
    });

    it("verifies a standard webhooks signature", async () => {
      const body = JSON.stringify([msysWebhookEvent()]);
      const secret = `whsec_${btoa("sparkpost-standard-secret")}`;
      const timestamp = String(Math.floor(Date.now() / 1000));
      const { signStandardWebhooks } = await import("@/lib/webhooks/standard-webhooks");
      const headers = new Headers({
        "webhook-id": "msg_1",
        "webhook-timestamp": timestamp,
        "webhook-signature": await signStandardWebhooks("msg_1", timestamp, body, secret),
      });

      await expect(adapter.verifyWebhook(body, headers, secret)).resolves.toBe(true);
    });

    it("falls back to a shared secret for legacy webhooks", async () => {
      const headers = new Headers({ authorization: "Bearer legacy-token" });

      await expect(adapter.verifyWebhook("[]", headers, "legacy-token")).resolves.toBe(true);
    });
  });
});
