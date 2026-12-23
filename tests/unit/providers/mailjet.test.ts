import { describe, it, expect, vi, beforeEach } from "vitest";
import { MailjetAdapter } from "@/lib/providers/mailjet";

const adapter = new MailjetAdapter();

const CREDENTIALS = { api_key: "public-key", api_secret: "private-secret" };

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
    Messages: [
      {
        Status: "success",
        To: [
          {
            Email: "recipient@example.com",
            MessageUUID: "uuid-1",
            MessageID: 456,
            MessageHref: "https://api.mailjet.com/v3/message/456",
          },
        ],
      },
    ],
  };
}

describe("MailjetAdapter", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  describe("send", () => {
    it("returns CREDENTIALS_MISSING without calling fetch when key or secret is absent", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      for (const credentials of [
        {},
        { api_key: "public-key" },
        { api_secret: "private-secret" },
      ] as Record<string, string>[]) {
        const result = await adapter.send(BASE_PARAMS, credentials);
        expect(result.success).toBe(false);
        expect(result.errorCode).toBe("CREDENTIALS_MISSING");
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs a Messages array with Basic auth to the v3.1 send endpoint", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.mailjet.com/v3.1/send");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Basic ${btoa("public-key:private-secret")}`);
      expect(headers["Content-Type"]).toBe("application/json");

      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        Messages: [
          {
            From: { Email: "onboarding@acme.dev", Name: "Acme" },
            To: [{ Email: "recipient@example.com" }, { Email: "other@example.com" }],
            Subject: "hello world",
            HTMLPart: "<p>it works!</p>",
          },
        ],
      });
    });

    it("splits display names on recipients", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, to: ["Bob <bob@example.com>"] }, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.Messages[0].To).toEqual([{ Email: "bob@example.com", Name: "Bob" }]);
    });

    it("sends TextPart and ReplyTo when provided", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(successBody()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        { ...BASE_PARAMS, textBody: "plain", replyTo: "support@acme.dev" },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      const message = body.Messages[0];
      expect(message.TextPart).toBe("plain");
      expect(message.ReplyTo).toEqual({ Email: "support@acme.dev" });
    });

    it("returns success with providerMessageId from the first recipient MessageID", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse(successBody())));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "456",
        costMicros: "250",
      });
    });

    it("fails when the message Status is not success", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          okResponse({
            Messages: [
              {
                Status: "error",
                Errors: [{ ErrorMessage: "Invalid sender" }],
                To: [],
              },
            ],
          }),
        ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_200");
      expect(result.errorMessage).toBe("HTTP 200: Invalid sender");
    });

    it("maps HTTP errors to HTTP_* codes", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(errorResponse(401, { Messages: [] }, "Unauthorized")),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_401");
      expect(result.errorMessage).toBe("HTTP 401: Unauthorized");
    });

    it("returns INVALID_RESPONSE when no recipient ID is present", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            okResponse({ Messages: [{ Status: "success", To: [{ Email: "a@b.c" }] }] }),
          ),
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
    function webhookEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        event: "sent",
        time: 1433333949,
        MessageID: 19421777835146490,
        mj_message_id: "19421777835146490",
        email: "recipient@mailjet.com",
        ...overrides,
      };
    }

    it("normalizes a sent event as a delivery", () => {
      const normalized = adapter.normalizeWebhookEvents(JSON.stringify(webhookEvent()))[0];

      expect(normalized?.eventType).toBe("delivered");
      expect(normalized?.providerMessageId).toBe("19421777835146490");
      expect(normalized?.recipient).toBe("recipient@mailjet.com");
      expect(normalized?.occurredAt).toBe("2015-06-03T12:19:09.000Z");
    });

    it("normalizes an open event", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify(webhookEvent({ event: "open" })),
      )[0];

      expect(normalized?.eventType).toBe("opened");
    });

    it("normalizes a click event", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify(webhookEvent({ event: "click" })),
      )[0];

      expect(normalized?.eventType).toBe("clicked");
    });

    it("normalizes a hard bounce", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify(webhookEvent({ event: "bounce", hard_bounce: true })),
      )[0];

      expect(normalized?.eventType).toBe("bounced");
    });

    it("ignores a soft bounce because it is not terminal", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify(webhookEvent({ event: "bounce", hard_bounce: false })),
      );

      expect(events).toEqual([]);
    });

    it("ignores a blocked event because Mailjet never sent the message", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify(webhookEvent({ event: "blocked" })),
      );

      expect(events).toEqual([]);
    });

    it("normalizes a spam report", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify(webhookEvent({ event: "spam" })),
      )[0];

      expect(normalized?.eventType).toBe("complained");
    });

    it("normalizes an unsubscribe", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify(webhookEvent({ event: "unsub" })),
      )[0];

      expect(normalized?.eventType).toBe("unsubscribed");
    });

    it("normalizes a grouped batch of events", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify([webhookEvent(), webhookEvent({ event: "open" })]),
      );

      expect(events.map((entry) => entry.eventType)).toEqual(["delivered", "opened"]);
    });

    it("returns no events for a malformed body", () => {
      expect(adapter.normalizeWebhookEvents("not json")).toEqual([]);
    });

    it("verifies a bearer credential", async () => {
      const headers = new Headers({ authorization: "Bearer token-123" });

      await expect(adapter.verifyWebhook("{}", headers, "token-123")).resolves.toBe(true);
    });
  });
});
