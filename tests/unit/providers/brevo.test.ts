import { describe, it, expect, vi, beforeEach } from "vitest";
import { BrevoAdapter } from "@/lib/providers/brevo";
import { fakeBrevoApiKey } from "../../helpers/fake-keys";

const adapter = new BrevoAdapter();

const CREDENTIALS = { api_key: fakeBrevoApiKey("provider") };

const BASE_PARAMS = {
  from: "Acme <onboarding@acme.dev>",
  to: ["recipient@example.com", "other@example.com"],
  subject: "hello world",
  htmlBody: "<p>it works!</p>",
};

function okResponse(
  body: unknown,
  status = 201,
): {
  ok: boolean;
  status: number;
  statusText: string;
  json: () => Promise<unknown>;
} {
  return {
    ok: true,
    status,
    statusText: "Created",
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

describe("BrevoAdapter", () => {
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
      expect(result.errorMessage).toBe("Brevo API key not configured");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs to https://api.brevo.com/v3/smtp/email with the api-key header", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ messageId: "<brevo_msg_1@smtp-relay.mailin.fr>" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.brevo.com/v3/smtp/email");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers["api-key"]).toBe(CREDENTIALS.api_key);
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("splits a labeled from address into the Brevo sender object", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ messageId: "<brevo_msg_2@smtp-relay.mailin.fr>" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.sender).toEqual({
        name: "Acme",
        email: "onboarding@acme.dev",
      });
    });

    it("uses the bare email as sender when the from address has no name", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ messageId: "<brevo_msg_3@smtp-relay.mailin.fr>" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, from: "noreply@acme.dev" }, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.sender).toEqual({ email: "noreply@acme.dev" });
    });

    it("strips surrounding quotes from the sender name", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ messageId: "<brevo_msg_4@smtp-relay.mailin.fr>" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, from: '"Acme Inc" <onboarding@acme.dev>' }, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.sender).toEqual({ name: "Acme Inc", email: "onboarding@acme.dev" });
    });

    it("maps recipients to Brevo's array of email objects", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ messageId: "<brevo_msg_5@smtp-relay.mailin.fr>" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.to).toEqual([{ email: "recipient@example.com" }, { email: "other@example.com" }]);
      expect(body.subject).toBe("hello world");
    });

    it("sends htmlContent/textContent and omits them when absent", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ messageId: "<brevo_msg_6@smtp-relay.mailin.fr>" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      let [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      let body = JSON.parse(init.body as string);
      expect(body.htmlContent).toBe("<p>it works!</p>");
      expect(body.textContent).toBeUndefined();
      expect(body.replyTo).toBeUndefined();

      await adapter.send(
        {
          ...BASE_PARAMS,
          htmlBody: undefined,
          textBody: "plain text",
          replyTo: "support@acme.dev",
        },
        CREDENTIALS,
      );

      [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
      body = JSON.parse(init.body as string);
      expect(body.htmlContent).toBeUndefined();
      expect(body.textContent).toBe("plain text");
      expect(body.replyTo).toEqual({ email: "support@acme.dev" });
    });

    it("returns success with providerMessageId from the documented { messageId } response", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ messageId: "<brevo_msg_7@smtp-relay.mailin.fr>" }));
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(true);
      expect(result.providerMessageId).toBe("<brevo_msg_7@smtp-relay.mailin.fr>");
      expect(result.latencyMs).toBeTypeOf("number");
      expect(result.costMicros).toBe("250");
    });

    it("maps Brevo error responses to a failed result with code and message", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(errorResponse(401, { code: "unauthorized", message: "Key not found" }));
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("unauthorized");
      expect(result.errorMessage).toBe("HTTP 401: Key not found");
      expect(result.latencyMs).toBeTypeOf("number");
    });

    it("falls back to the HTTP status code when the error body is not JSON", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        json: () => Promise.reject(new Error("not json")),
      });
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_503");
      expect(result.errorMessage).toBe("HTTP 503: Service Unavailable");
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
    it("normalizes a delivered event", () => {
      const event = adapter.normalizeWebhookEvent({
        event: "delivered",
        email: "recipient@example.com",
        "message-id": "<brevo_msg_1@smtp-relay.mailin.fr>",
        date: "2026-09-21T10:30:00.000Z",
      });

      expect(event).not.toBeNull();
      expect(event?.eventType).toBe("delivered");
      expect(event?.providerMessageId).toBe("<brevo_msg_1@smtp-relay.mailin.fr>");
      expect(event?.recipient).toBe("recipient@example.com");
      expect(event?.occurredAt).toBe("2026-09-21T10:30:00.000Z");
    });

    it("normalizes a hard bounce to 'bounced'", () => {
      const hard = adapter.normalizeWebhookEvent({
        event: "hard_bounce",
        email: "bounced@example.com",
        "message-id": "<brevo_msg_2@smtp-relay.mailin.fr>",
        date: "2026-09-21T10:30:00.000Z",
      });

      expect(hard?.eventType).toBe("bounced");
    });

    it("ignores a soft bounce so the address is never suppressed", () => {
      const soft = adapter.normalizeWebhookEvent({
        event: "soft_bounce",
        email: "deferred@example.com",
        "message-id": "<brevo_msg_3@smtp-relay.mailin.fr>",
        date: "2026-09-21T10:30:00.000Z",
      });

      expect(soft).toBeNull();
    });

    it("normalizes an invalid email to 'bounced'", () => {
      const invalid = adapter.normalizeWebhookEvent({
        event: "invalid_email",
        email: "invalid@example.com",
        "message-id": "<brevo_msg_5@smtp-relay.mailin.fr>",
        date: "2026-09-21T10:30:00.000Z",
      });

      expect(invalid?.eventType).toBe("bounced");
    });

    it("ignores the events that carry no delivery outcome", () => {
      for (const event of ["request", "deferred", "blocked", "error"]) {
        expect(
          adapter.normalizeWebhookEvent({
            event,
            email: "recipient@example.com",
            "message-id": "<brevo_msg_6@smtp-relay.mailin.fr>",
            date: "2026-09-21T10:30:00.000Z",
          }),
        ).toBeNull();
      }
    });

    it("normalizes spam to 'complained'", () => {
      const event = adapter.normalizeWebhookEvent({
        event: "spam",
        email: "complainer@example.com",
        "message-id": "<brevo_msg_4@smtp-relay.mailin.fr>",
        date: "2026-09-21T10:30:00.000Z",
      });

      expect(event?.eventType).toBe("complained");
    });

    it("normalizes opened, clicked and unsubscribed events", () => {
      const opened = adapter.normalizeWebhookEvent({
        event: "opened",
        "message-id": "m1",
        date: "2026-09-21T10:30:00.000Z",
      });
      const uniqueOpened = adapter.normalizeWebhookEvent({
        event: "unique_opened",
        "message-id": "m1",
        date: "2026-09-21T10:30:00.000Z",
      });
      const clicked = adapter.normalizeWebhookEvent({
        event: "click",
        "message-id": "m2",
        date: "2026-09-21T10:30:00.000Z",
      });
      const unsubscribed = adapter.normalizeWebhookEvent({
        event: "unsubscribed",
        "message-id": "m3",
        date: "2026-09-21T10:30:00.000Z",
      });

      expect(opened?.eventType).toBe("opened");
      expect(uniqueOpened?.eventType).toBe("opened");
      expect(clicked?.eventType).toBe("clicked");
      expect(unsubscribed?.eventType).toBe("unsubscribed");
    });

    it("returns null for event types with no normalized equivalent", () => {
      expect(adapter.normalizeWebhookEvent({ event: "sent" })).toBeNull();
      expect(adapter.normalizeWebhookEvent({ event: "queued" })).toBeNull();
      expect(adapter.normalizeWebhookEvent({ event: "clicked" })).toBeNull();
      expect(adapter.normalizeWebhookEvent({})).toBeNull();
    });

    it("falls back to Date.now() when the date is missing or invalid", () => {
      const before = Date.now();
      const event = adapter.normalizeWebhookEvent({
        event: "delivered",
        "message-id": "m4",
      });
      const after = Date.now();

      expect(event?.occurredAt).toBeTypeOf("string");
      const parsed = new Date(event?.occurredAt ?? "").getTime();
      expect(parsed).toBeGreaterThanOrEqual(before);
      expect(parsed).toBeLessThanOrEqual(after);
    });
  });

  describe("verifyWebhook", () => {
    const SECRET = "esiray_brevo_webhook_token_abc123";
    const BODY = JSON.stringify({
      event: "delivered",
      email: "delivered@brevo.dev",
      "message-id": "<brevo_msg_1@smtp-relay.mailin.fr>",
    });

    it("accepts a request with a matching Authorization bearer token", async () => {
      const headers = new Headers({ authorization: `Bearer ${SECRET}` });

      const result = await adapter.verifyWebhook(BODY, headers, SECRET);

      expect(result).toBe(true);
    });

    it("accepts extra whitespace around the bearer token", async () => {
      const headers = new Headers({
        authorization: `Bearer   ${SECRET}`,
      });

      const result = await adapter.verifyWebhook(BODY, headers, SECRET);

      expect(result).toBe(true);
    });

    it("rejects a request with a different secret", async () => {
      const headers = new Headers({
        authorization: "Bearer esiray_attacker_token_xyz",
      });

      const result = await adapter.verifyWebhook(BODY, headers, SECRET);

      expect(result).toBe(false);
    });

    it("rejects when the Authorization header is missing", async () => {
      const result = await adapter.verifyWebhook(BODY, new Headers(), SECRET);

      expect(result).toBe(false);
    });

    it("rejects non-bearer authorization schemes", async () => {
      const headers = new Headers({ authorization: `Basic ${SECRET}` });

      const result = await adapter.verifyWebhook(BODY, headers, SECRET);

      expect(result).toBe(false);
    });

    it("rejects when the stored secret is empty", async () => {
      const headers = new Headers({ authorization: `Bearer ${SECRET}` });

      const result = await adapter.verifyWebhook(BODY, headers, "");

      expect(result).toBe(false);
    });
  });
});
