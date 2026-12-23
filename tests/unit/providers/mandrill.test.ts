import { describe, it, expect, vi, beforeEach } from "vitest";
import { MandrillAdapter } from "@/lib/providers/mandrill";

const adapter = new MandrillAdapter();

const CREDENTIALS = { api_key: "MANDRILL_API_KEY" };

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

function sentResults() {
  return [
    { email: "recipient@example.com", status: "sent", _id: "abc123", reject_reason: null },
    { email: "other@example.com", status: "queued", _id: "def456", reject_reason: null },
  ];
}

describe("MandrillAdapter", () => {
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

    it("POSTs the key in the body with a structured message", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(sentResults()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://mandrillapp.com/api/1.0/messages/send.json");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBe("application/json");

      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        key: "MANDRILL_API_KEY",
        message: {
          from_email: "onboarding@acme.dev",
          from_name: "Acme",
          to: [
            { email: "recipient@example.com", type: "to" },
            { email: "other@example.com", type: "to" },
          ],
          subject: "hello world",
          html: "<p>it works!</p>",
        },
      });
    });

    it("splits display names on recipients", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(sentResults()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, to: ["Bob <bob@example.com>"] }, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.message.to).toEqual([{ email: "bob@example.com", name: "Bob", type: "to" }]);
    });

    it("sends text and Reply-To header when provided", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse(sentResults()));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        {
          ...BASE_PARAMS,
          from: "onboarding@acme.dev",
          textBody: "plain",
          replyTo: "support@acme.dev",
        },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.message.from_name).toBeUndefined();
      expect(body.message.text).toBe("plain");
      expect(body.message.headers).toEqual({ "Reply-To": "support@acme.dev" });
    });

    it("succeeds with the first accepted _id when any recipient is sent or queued", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          okResponse([
            {
              email: "bad@example.com",
              status: "rejected",
              _id: "x",
              reject_reason: "hard-bounce",
            },
            ...sentResults(),
          ]),
        ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "abc123",
        costMicros: "2000",
      });
    });

    it("fails with reject reasons when every recipient is rejected", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          okResponse([
            { email: "a@example.com", status: "rejected", _id: "x1", reject_reason: "hard-bounce" },
            { email: "b@example.com", status: "invalid", _id: "x2", reject_reason: null },
          ]),
        ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("ALL_RECIPIENTS_REJECTED");
      expect(result.errorMessage).toContain("a@example.com: hard-bounce");
    });

    it("maps error envelopes to HTTP_* codes", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            errorResponse(
              500,
              { status: "error", code: 500, name: "GeneralError", message: "Chunk is empty" },
              "Internal Server Error",
            ),
          ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_500");
      expect(result.errorMessage).toBe("HTTP 500: GeneralError: Chunk is empty");
    });

    it("returns INVALID_RESPONSE for a non-array body", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse({ status: "error" })));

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
    function mandrillFormBody(events: unknown): string {
      return `mandrill_events=${encodeURIComponent(JSON.stringify(events))}`;
    }

    function webhookEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        event: "open",
        ts: 1365109999,
        msg: {
          ts: 1365109999,
          subject: "Roses Are Red",
          email: "flowerfriend@example.com",
          state: "sent",
          _id: "7761629",
        },
        ...overrides,
      };
    }

    it("normalizes an open event from the form body", () => {
      const normalized = adapter.normalizeWebhookEvents(mandrillFormBody([webhookEvent()]))[0];

      expect(normalized?.eventType).toBe("opened");
      expect(normalized?.providerMessageId).toBe("7761629");
      expect(normalized?.recipient).toBe("flowerfriend@example.com");
      expect(normalized?.occurredAt).toBe("2013-04-04T21:13:19.000Z");
    });

    it("normalizes a delivered event", () => {
      const normalized = adapter.normalizeWebhookEvents(
        mandrillFormBody([webhookEvent({ event: "delivered" })]),
      )[0];

      expect(normalized?.eventType).toBe("delivered");
    });

    it("normalizes a click event", () => {
      const normalized = adapter.normalizeWebhookEvents(
        mandrillFormBody([webhookEvent({ event: "click" })]),
      )[0];

      expect(normalized?.eventType).toBe("clicked");
    });

    it("normalizes a hard bounce", () => {
      const normalized = adapter.normalizeWebhookEvents(
        mandrillFormBody([webhookEvent({ event: "hard_bounce" })]),
      )[0];

      expect(normalized?.eventType).toBe("bounced");
    });

    it("ignores a soft bounce because it is not terminal", () => {
      const events = adapter.normalizeWebhookEvents(
        mandrillFormBody([webhookEvent({ event: "soft_bounce" })]),
      );

      expect(events).toEqual([]);
    });

    it("ignores a deferral", () => {
      const events = adapter.normalizeWebhookEvents(
        mandrillFormBody([webhookEvent({ event: "deferral" })]),
      );

      expect(events).toEqual([]);
    });

    it("normalizes a spam report", () => {
      const normalized = adapter.normalizeWebhookEvents(
        mandrillFormBody([webhookEvent({ event: "spam" })]),
      )[0];

      expect(normalized?.eventType).toBe("complained");
    });

    it("normalizes an unsubscribe", () => {
      const normalized = adapter.normalizeWebhookEvents(
        mandrillFormBody([webhookEvent({ event: "unsub" })]),
      )[0];

      expect(normalized?.eventType).toBe("unsubscribed");
    });

    it("normalizes every event of a batch", () => {
      const events = adapter.normalizeWebhookEvents(
        mandrillFormBody([
          webhookEvent(),
          webhookEvent({ event: "click" }),
          webhookEvent({ event: "delivered" }),
        ]),
      );

      expect(events.map((entry) => entry.eventType)).toEqual(["opened", "clicked", "delivered"]);
    });

    it("returns no events when the form field is missing", () => {
      expect(adapter.normalizeWebhookEvents("other=1")).toEqual([]);
    });

    it("returns no events when the payload is not valid JSON", () => {
      expect(adapter.normalizeWebhookEvents("mandrill_events=%7Bbroken")).toEqual([]);
    });

    it("rejects a request without a signature header", async () => {
      await expect(
        adapter.verifyWebhook(mandrillFormBody([webhookEvent()]), new Headers(), "auth-key", {
          url: "https://app.esiray.test/api/webhooks/mandrill/conn_001",
        }),
      ).resolves.toBe(false);
    });
  });
});
