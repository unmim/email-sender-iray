import { describe, it, expect, vi, beforeEach } from "vitest";
import { Smtp2GoAdapter } from "@/lib/providers/smtp2go";
import { fakeSmtp2goApiKey } from "../../helpers/fake-keys";

const adapter = new Smtp2GoAdapter();

const CREDENTIALS = { api_key: fakeSmtp2goApiKey("provider") };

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

describe("Smtp2GoAdapter", () => {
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
      expect(result.errorMessage).toBe("SMTP2GO API key not configured");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs to https://api.smtp2go.com/v3/email/send with the X-Smtp2go-Api-Key header", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ data: { email_id: "v3-abc123" } }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.smtp2go.com/v3/email/send");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers["X-Smtp2go-Api-Key"]).toBe(CREDENTIALS.api_key);
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("sends sender, to array, subject and html_body in the request body", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ data: { email_id: "v3-abc123" } }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        sender: "Acme <onboarding@acme.dev>",
        to: ["recipient@example.com", "other@example.com"],
        subject: "hello world",
        html_body: "<p>it works!</p>",
      });
    });

    it("sends text_body and the reply-to as a custom header when provided", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ data: { email_id: "v3-abc123" } }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        {
          ...BASE_PARAMS,
          htmlBody: undefined,
          textBody: "plain text",
          replyTo: "support@acme.dev",
        },
        CREDENTIALS,
      );

      let [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      let body = JSON.parse(init.body as string);
      expect(body.html_body).toBeUndefined();
      expect(body.text_body).toBe("plain text");
      expect(body.custom_headers).toEqual([{ header: "Reply-To", value: "support@acme.dev" }]);
      expect(body).not.toHaveProperty("reply_to");

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
      body = JSON.parse(init.body as string);
      expect(body.text_body).toBeUndefined();
      expect(body.custom_headers).toBeUndefined();
    });

    it("returns success with providerMessageId from data.email_id", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        okResponse({
          request_id: "req_123",
          data: { email_id: "v3-abc123", sg_email_id: "sg_123" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(true);
      expect(result.providerMessageId).toBe("v3-abc123");
      expect(result.latencyMs).toBeTypeOf("number");
      expect(result.costMicros).toBe("1000");
    });

    it("maps SMTP2GO error responses to a failed result", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        errorResponse(401, {
          request_id: "req_401",
          error_code: "EInvalidApiKey",
          error_description: "Invalid API key",
        }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("EInvalidApiKey");
      expect(result.errorMessage).toBe("HTTP 401: Invalid API key");
      expect(result.latencyMs).toBeTypeOf("number");
    });

    it("treats an HTTP 200 response carrying error_code as a failure", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        okResponse({
          request_id: "req_200",
          error_code: "EInvalidRequest",
          error_description: "Missing sender",
        }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("EInvalidRequest");
      expect(result.errorMessage).toBe("HTTP 200: Missing sender");
    });

    it("reports INVALID_RESPONSE when a successful response has no email_id", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ request_id: "req_204" }));
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("INVALID_RESPONSE");
      expect(result.errorMessage).toContain("data.email_id");
    });

    it("falls back to the HTTP status code when the error body is not JSON", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: () => Promise.reject(new Error("not json")),
      });
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_500");
      expect(result.errorMessage).toBe("HTTP 500: Internal Server Error");
    });

    it("reports TIMEOUT when the request is aborted after 10 seconds", async () => {
      const abortError = Object.assign(new Error("The operation was aborted"), {
        name: "AbortError",
      });
      const fetchMock = vi.fn().mockRejectedValue(abortError);
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("TIMEOUT");
      expect(result.errorMessage).toContain("timed out after 10 seconds");
    });

    it("reports REQUEST_FAILED on network errors", async () => {
      const fetchMock = vi.fn().mockRejectedValue(new Error("network down"));
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("REQUEST_FAILED");
      expect(result.errorMessage).toBe("network down");
    });
  });

  describe("normalizeWebhookEvent", () => {
    it("normalizes a delivery event", () => {
      const event = adapter.normalizeWebhookEvent({
        event: "delivered",
        email_id: "email_123",
        "message-id": "sender-message-id",
        rcpt: "recipient@example.com",
        time: 1770146431,
      });

      expect(event?.eventType).toBe("delivered");
      expect(event?.providerMessageId).toBe("email_123");
      expect(event?.recipient).toBe("recipient@example.com");
      expect(event?.occurredAt).toBe("2026-02-03T19:20:31.000Z");
    });

    it("normalizes an open event", () => {
      expect(
        adapter.normalizeWebhookEvent({ event: "open", email_id: "email_123" })?.eventType,
      ).toBe("opened");
    });

    it("normalizes a click event", () => {
      expect(
        adapter.normalizeWebhookEvent({ event: "click", email_id: "email_123" })?.eventType,
      ).toBe("clicked");
    });

    it("normalizes a spam report to 'complained'", () => {
      expect(
        adapter.normalizeWebhookEvent({ event: "spam", email_id: "email_123" })?.eventType,
      ).toBe("complained");
    });

    it("normalizes an unsubscribe event", () => {
      expect(
        adapter.normalizeWebhookEvent({ event: "unsubscribe", email_id: "email_123" })?.eventType,
      ).toBe("unsubscribed");
    });

    it("normalizes a hard bounce to 'bounced'", () => {
      expect(
        adapter.normalizeWebhookEvent({
          event: "bounce",
          bounce: "hard",
          email_id: "email_123",
        })?.eventType,
      ).toBe("bounced");
    });

    it("ignores a soft bounce because it is not terminal", () => {
      expect(
        adapter.normalizeWebhookEvent({
          event: "bounce",
          bounce: "soft",
          email_id: "email_123",
        }),
      ).toBeNull();
    });

    it("ignores a reject because no delivery was attempted", () => {
      expect(adapter.normalizeWebhookEvent({ event: "reject", email_id: "email_123" })).toBeNull();
    });

    it("returns null for event types with no normalized equivalent", () => {
      expect(
        adapter.normalizeWebhookEvent({ event: "processed", email_id: "email_123" }),
      ).toBeNull();
      expect(adapter.normalizeWebhookEvent({ event: "queued", email_id: "email_123" })).toBeNull();
      expect(adapter.normalizeWebhookEvent({})).toBeNull();
    });

    it("offers the sender message id as an alternative id", () => {
      const event = adapter.normalizeWebhookEvent({
        event: "delivered",
        email_id: "email_123",
        "message-id": "sender-message-id",
      });

      expect(event?.providerMessageIds).toEqual(["email_123", "sender-message-id"]);
    });

    it("falls back to Date.now() when the timestamp is missing or invalid", () => {
      const before = Date.now();
      const event = adapter.normalizeWebhookEvent({ event: "delivered", email_id: "email_123" });
      const after = Date.now();

      expect(event?.occurredAt).toBeTypeOf("string");
      const parsed = new Date(event?.occurredAt ?? "").getTime();
      expect(parsed).toBeGreaterThanOrEqual(before);
      expect(parsed).toBeLessThanOrEqual(after);
    });
  });

  describe("normalizeWebhookEvents", () => {
    const formHeaders = new Headers({
      "content-type": "application/x-www-form-urlencoded",
    });
    const jsonHeaders = new Headers({ "content-type": "application/json" });

    it("parses a form-encoded delivery payload", () => {
      const body = [
        "event=delivered",
        "email_id=email_123",
        "message-id=sender-message-id",
        "rcpt=recipient%40example.com",
        "time=1770146431",
      ].join("&");

      const events = adapter.normalizeWebhookEvents(body, formHeaders);

      expect(events).toHaveLength(1);
      expect(events[0]?.eventType).toBe("delivered");
      expect(events[0]?.providerMessageId).toBe("email_123");
      expect(events[0]?.providerMessageIds).toEqual(["email_123", "sender-message-id"]);
      expect(events[0]?.recipient).toBe("recipient@example.com");
      expect(events[0]?.occurredAt).toBe("2026-02-03T19:20:31.000Z");
    });

    it("treats '+' in a form body as a space", () => {
      const events = adapter.normalizeWebhookEvents(
        "event=bounce&bounce=hard&email_id=email_123&message=mailbox+full",
        formHeaders,
      );

      expect(events[0]?.eventType).toBe("bounced");
      expect(events[0]?.rawPayload.message).toBe("mailbox full");
    });

    it("ignores a form-encoded soft bounce", () => {
      const events = adapter.normalizeWebhookEvents(
        "event=bounce&bounce=soft&email_id=email_123",
        formHeaders,
      );

      expect(events).toEqual([]);
    });

    it("parses a single JSON event", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify({ event: "click", email_id: "email_123" }),
        jsonHeaders,
      );

      expect(events).toHaveLength(1);
      expect(events[0]?.eventType).toBe("clicked");
    });

    it("parses a JSON events array", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify({
          events: [
            { event: "delivered", email_id: "email_1" },
            { event: "spam", email_id: "email_2" },
          ],
        }),
        jsonHeaders,
      );

      expect(events.map((event) => event.eventType)).toEqual(["delivered", "complained"]);
    });

    it("detects JSON without a content type", () => {
      const events = adapter.normalizeWebhookEvents(
        '{"event":"open","email_id":"email_123"}',
        new Headers(),
      );

      expect(events[0]?.eventType).toBe("opened");
    });

    it("returns an empty list for a malformed JSON body", () => {
      expect(adapter.normalizeWebhookEvents("{not json", jsonHeaders)).toEqual([]);
    });

    it("returns an empty list for an unmapped form event", () => {
      expect(
        adapter.normalizeWebhookEvents("event=processed&email_id=email_123", formHeaders),
      ).toEqual([]);
    });
  });

  describe("webhook receiver", () => {
    it("verifies a bearer credential", async () => {
      const headers = new Headers({ authorization: "Bearer token-123" });

      await expect(adapter.verifyWebhook("{}", headers, "token-123")).resolves.toBe(true);
    });

    it("rejects a wrong credential", async () => {
      const headers = new Headers({ authorization: "Bearer nope" });

      await expect(adapter.verifyWebhook("{}", headers, "token-123")).resolves.toBe(false);
    });
  });
});
