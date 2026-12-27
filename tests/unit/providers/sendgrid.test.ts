import { describe, it, expect, vi, beforeEach } from "vitest";
import { SendGridAdapter } from "@/lib/providers/sendgrid";
import { fakeSendGridApiKey } from "../../helpers/fake-keys";

const adapter = new SendGridAdapter();

const CREDENTIALS = { api_key: fakeSendGridApiKey("provider") };

const BASE_PARAMS = {
  from: "Acme <onboarding@acme.dev>",
  to: ["recipient@example.com", "other@example.com"],
  subject: "hello world",
  htmlBody: "<p>it works!</p>",
};

function acceptedResponse(messageId: string | null): {
  ok: boolean;
  status: number;
  statusText: string;
  headers: { get: (name: string) => string | null };
  json: () => Promise<unknown>;
} {
  return {
    ok: true,
    status: 202,
    statusText: "Accepted",
    headers: { get: () => messageId },
    json: () => Promise.resolve(null),
  };
}

function errorResponse(status: number, body: unknown, statusText = "") {
  return {
    ok: false,
    status,
    statusText,
    headers: { get: () => null },
    json: () => Promise.resolve(body),
  };
}

describe("SendGridAdapter", () => {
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

    it("POSTs personalizations with Bearer auth to the v3 mail send endpoint", async () => {
      const fetchMock = vi.fn().mockResolvedValue(acceptedResponse("sg-id-1"));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.sendgrid.com/v3/mail/send");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${CREDENTIALS.api_key}`);
      expect(headers["Content-Type"]).toBe("application/json");

      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        personalizations: [
          {
            to: [{ email: "recipient@example.com" }, { email: "other@example.com" }],
            subject: "hello world",
          },
        ],
        from: { email: "onboarding@acme.dev", name: "Acme" },
        subject: "hello world",
        content: [{ type: "text/html", value: "<p>it works!</p>" }],
      });
    });

    it("splits display names on recipients", async () => {
      const fetchMock = vi.fn().mockResolvedValue(acceptedResponse("sg-id-1"));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, to: ["Bob <bob@example.com>"] }, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.personalizations[0].to).toEqual([{ email: "bob@example.com", name: "Bob" }]);
    });

    it("sends text content and reply_to when provided", async () => {
      const fetchMock = vi.fn().mockResolvedValue(acceptedResponse("sg-id-1"));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        {
          ...BASE_PARAMS,
          from: "onboarding@acme.dev",
          textBody: "plain text",
          replyTo: "Support <support@acme.dev>",
        },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.content).toEqual([
        { type: "text/plain", value: "plain text" },
        { type: "text/html", value: "<p>it works!</p>" },
      ]);
      expect(body.from).toEqual({ email: "onboarding@acme.dev" });
      expect(body.reply_to).toEqual({
        email: "support@acme.dev",
        name: "Support",
      });
    });

    it("treats 202 with empty body as success with the x-message-id header", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(acceptedResponse("sg-id-1")));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "sg-id-1",
        costMicros: "900",
      });
    });

    it("succeeds without providerMessageId when the header is absent", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(acceptedResponse(null)));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(true);
      expect(result).not.toHaveProperty("providerMessageId");
    });

    it("maps error bodies to HTTP_* codes with joined messages", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          errorResponse(
            400,
            {
              errors: [
                { message: "The from address does not match", field: "from" },
                { message: "Bad request", field: null },
              ],
            },
            "Bad Request",
          ),
        ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_400");
      expect(result.errorMessage).toBe("HTTP 400: The from address does not match; Bad request");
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
    /**
     * The v3 Mail Send API (the only send path ESIray uses) answers with an
     * `x-message-id` header such as `3CictmYXRcyZrrpy6Scw0w`, and every
     * webhook event reports `sg_message_id` with a processing suffix appended
     * to that same token.
     */
    function webhookEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        email: "alex@example.com",
        timestamp: 1513299569,
        "smtp-id": "<14c5d75ce93.dfd.64b469@ismtpd-555>",
        event: "delivered",
        sg_event_id: "rWVYmVk90MjZJ9iohOBa3w==",
        sg_message_id: "3CictmYXRcyZrrpy6Scw0w.filter0454p1iad2-22931-5D51CA44-3.0",
        ...overrides,
      };
    }

    it("normalizes a delivered event", () => {
      const normalized = adapter.normalizeWebhookEvents(JSON.stringify([webhookEvent()]))[0];

      expect(normalized?.eventType).toBe("delivered");
      expect(normalized?.providerMessageId).toBe(
        "3CictmYXRcyZrrpy6Scw0w.filter0454p1iad2-22931-5D51CA44-3.0",
      );
      expect(normalized?.recipient).toBe("alex@example.com");
      expect(normalized?.occurredAt).toBe("2017-12-15T00:59:29.000Z");
    });

    it("normalizes every event of a batch", () => {
      const body = JSON.stringify([
        webhookEvent(),
        webhookEvent({ event: "open" }),
        webhookEvent({ event: "click" }),
      ]);

      const events = adapter.normalizeWebhookEvents(body);

      expect(events.map((entry) => entry.eventType)).toEqual(["delivered", "opened", "clicked"]);
    });

    it("normalizes a hard bounce", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([webhookEvent({ event: "bounce", type: "bounce" })]),
      )[0];

      expect(normalized?.eventType).toBe("bounced");
    });

    it("ignores a blocked bounce because it is temporary", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify([webhookEvent({ event: "bounce", type: "blocked" })]),
      );

      expect(events).toEqual([]);
    });

    it("ignores a dropped event because no delivery was attempted", () => {
      const events = adapter.normalizeWebhookEvents(
        JSON.stringify([webhookEvent({ event: "dropped" })]),
      );

      expect(events).toEqual([]);
    });

    it("normalizes a spam report", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([webhookEvent({ event: "spamreport" })]),
      )[0];

      expect(normalized?.eventType).toBe("complained");
    });

    it("normalizes an unsubscribe", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([webhookEvent({ event: "unsubscribe" })]),
      )[0];

      expect(normalized?.eventType).toBe("unsubscribed");
    });

    it("offers the originating SMTP id as an alternative id", () => {
      const normalized = adapter.normalizeWebhookEvents(JSON.stringify([webhookEvent()]))[0];

      expect(normalized?.providerMessageIds).toEqual([
        "3CictmYXRcyZrrpy6Scw0w",
        "<14c5d75ce93.dfd.64b469@ismtpd-555>",
      ]);
    });

    it("offers the x-message-id as a correlation candidate because sg_message_id carries a suffix", () => {
      const normalized = adapter.normalizeWebhookEvents(JSON.stringify([webhookEvent()]))[0];

      expect(normalized?.providerMessageId).toBe(
        "3CictmYXRcyZrrpy6Scw0w.filter0454p1iad2-22931-5D51CA44-3.0",
      );
      expect(normalized?.providerMessageIds).toContain("3CictmYXRcyZrrpy6Scw0w");
    });

    it("trims the leading whitespace SendGrid sometimes adds to sg_message_id", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([
          webhookEvent({
            sg_message_id: " 3CictmYXRcyZrrpy6Scw0w.filter0454p1iad2-22931-5D51CA44-3.0",
          }),
        ]),
      )[0];

      expect(normalized?.providerMessageId).toBe(
        "3CictmYXRcyZrrpy6Scw0w.filter0454p1iad2-22931-5D51CA44-3.0",
      );
      expect(normalized?.providerMessageIds).toContain("3CictmYXRcyZrrpy6Scw0w");
    });

    it("keeps the full sg_message_id when it has no processing suffix", () => {
      const normalized = adapter.normalizeWebhookEvents(
        JSON.stringify([webhookEvent({ sg_message_id: "3CictmYXRcyZrrpy6Scw0w" })]),
      )[0];

      expect(normalized?.providerMessageId).toBe("3CictmYXRcyZrrpy6Scw0w");
      expect(normalized?.providerMessageIds).toEqual([
        "3CictmYXRcyZrrpy6Scw0w",
        "<14c5d75ce93.dfd.64b469@ismtpd-555>",
      ]);
    });

    it("returns no events for a malformed body", () => {
      expect(adapter.normalizeWebhookEvents("not json")).toEqual([]);
    });

    it("rejects a request without the signature headers", async () => {
      await expect(adapter.verifyWebhook("[]", new Headers(), "pem")).resolves.toBe(false);
    });
  });
});
