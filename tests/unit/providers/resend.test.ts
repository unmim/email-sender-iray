import { describe, it, expect, vi, beforeEach } from "vitest";
import { ResendAdapter } from "@/lib/providers/resend";
import { signStandardWebhooks } from "@/lib/webhooks/standard-webhooks";
import { fakeResendApiKey } from "../../helpers/fake-keys";

const adapter = new ResendAdapter();

const CREDENTIALS = { api_key: fakeResendApiKey("provider") };

const BASE_PARAMS = {
  from: "Acme <onboarding@resend.dev>",
  to: ["delivered@resend.dev"],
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

describe("ResendAdapter", () => {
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
      expect(result.errorMessage).toBe("Resend API key not configured");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs to https://api.resend.com/emails with Bearer auth", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.resend.com/emails");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers["Authorization"]).toBe(`Bearer ${CREDENTIALS.api_key}`);
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("includes a User-Agent header (Resend blocks requests without one with 403 error 1010)", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers["User-Agent"]).toBe("ESIray/1.0");
    });

    it("sends from, to, subject and html in the request body", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        from: "Acme <onboarding@resend.dev>",
        to: ["delivered@resend.dev"],
        subject: "hello world",
        html: "<p>it works!</p>",
      });
    });

    it("includes reply_to when provided and omits it when absent", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ id: "resend_msg_1" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, replyTo: "support@resend.dev" }, CREDENTIALS);

      let [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      let body = JSON.parse(init.body as string);
      expect(body.reply_to).toBe("support@resend.dev");

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
      body = JSON.parse(init.body as string);
      expect(body.reply_to).toBeUndefined();
    });

    it("includes text body when provided instead of html", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ id: "resend_msg_2" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        { ...BASE_PARAMS, htmlBody: undefined, textBody: "plain text" },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.text).toBe("plain text");
      expect(body.html).toBeUndefined();
    });

    it("returns success with providerMessageId from the documented { id } response", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(true);
      expect(result.providerMessageId).toBe("49a3999c-0ce1-4ea6-ab68-afcd6dc2e794");
      expect(result.latencyMs).toBeTypeOf("number");
      expect(result.costMicros).toBe("400");
    });

    it("maps Resend validation_error responses to a failed result", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        errorResponse(
          422,
          {
            name: "validation_error",
            message:
              "You can only send testing emails to your own email address (delivered@resend.dev)",
          },
          "Unprocessable Entity",
        ),
      );
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("validation_error");
      expect(result.errorMessage).toContain("HTTP 422");
      expect(result.errorMessage).toContain("testing emails");
      expect(result.latencyMs).toBeTypeOf("number");
    });

    it("includes the HTTP status in auth failure diagnostics", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          errorResponse(401, { name: "application_error", message: "Unauthenticated" }),
        );
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("application_error");
      expect(result.errorMessage).toBe("HTTP 401: Unauthenticated");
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

    it("falls back to the bare HTTP status when no detail is available", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "",
        json: () => Promise.reject(new Error("not json")),
      });
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_500");
      expect(result.errorMessage).toBe("HTTP 500");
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

    it("sends to Resend's official labeled test addresses unchanged", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ id: "resend_msg_3" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        { ...BASE_PARAMS, to: ["delivered+user1@resend.dev", "bounced+signup@resend.dev"] },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.to).toEqual(["delivered+user1@resend.dev", "bounced+signup@resend.dev"]);
    });

    it("sends the Idempotency-Key header when an idempotencyKey is provided", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        { ...BASE_PARAMS, idempotencyKey: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" },
        CREDENTIALS,
      );

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers["Idempotency-Key"]).toBe("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d");
    });

    it("omits the Idempotency-Key header when no idempotencyKey is provided", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers["Idempotency-Key"]).toBeUndefined();
    });
  });

  describe("normalizeWebhookEvent", () => {
    it("normalizes email.delivered to 'delivered'", () => {
      const event = adapter.normalizeWebhookEvent({
        type: "email.delivered",
        created_at: "2026-09-18T10:30:00.000Z",
        data: {
          email_id: "56761188-7520-42d8-8898-ff6fc54ce618",
          from: "Acme <onboarding@resend.dev>",
          to: ["delivered@resend.dev"],
          subject: "hello world",
        },
      });

      expect(event).not.toBeNull();
      expect(event?.eventType).toBe("delivered");
      expect(event?.providerMessageId).toBe("56761188-7520-42d8-8898-ff6fc54ce618");
      expect(event?.recipient).toBe("delivered@resend.dev");
      expect(event?.occurredAt).toBe("2026-09-18T10:30:00.000Z");
    });

    it("normalizes email.bounced to 'bounced'", () => {
      const event = adapter.normalizeWebhookEvent({
        type: "email.bounced",
        created_at: "2026-09-18T23:41:12.126Z",
        data: {
          email_id: "56761188-7520-42d8-8898-ff6fc54ce618",
          from: "Acme <onboarding@resend.dev>",
          to: ["bounced+signup@resend.dev"],
          subject: "hello world",
          bounce: {
            message: "The recipient's email address was permanently rejected.",
            subType: "Suppressed",
            type: "Permanent",
          },
        },
      });

      expect(event?.eventType).toBe("bounced");
      expect(event?.recipient).toBe("bounced+signup@resend.dev");
    });

    it("normalizes email.complained to 'complained'", () => {
      const event = adapter.normalizeWebhookEvent({
        type: "email.complained",
        created_at: "2026-09-18T10:00:00.000Z",
        data: {
          email_id: "abc-123",
          from: "Acme <onboarding@resend.dev>",
          to: ["complained@resend.dev"],
          subject: "hello world",
        },
      });

      expect(event?.eventType).toBe("complained");
    });

    it("normalizes email.opened and email.clicked", () => {
      const opened = adapter.normalizeWebhookEvent({
        type: "email.opened",
        created_at: "2026-09-18T10:00:00.000Z",
        data: { email_id: "abc-123", to: ["delivered@resend.dev"] },
      });
      const clicked = adapter.normalizeWebhookEvent({
        type: "email.clicked",
        created_at: "2026-09-18T10:01:00.000Z",
        data: { email_id: "abc-123", to: ["delivered@resend.dev"] },
      });

      expect(opened?.eventType).toBe("opened");
      expect(clicked?.eventType).toBe("clicked");
    });

    it("returns null for unknown or missing event types", () => {
      expect(adapter.normalizeWebhookEvent({ type: "email.failed" })).toBeNull();
      expect(adapter.normalizeWebhookEvent({ type: "domain.created" })).toBeNull();
      expect(adapter.normalizeWebhookEvent({})).toBeNull();
    });

    it("falls back to Date.now() when created_at is absent", () => {
      const before = Date.now();
      const event = adapter.normalizeWebhookEvent({
        type: "email.delivered",
        data: { email_id: "abc-123" },
      });
      const after = Date.now();

      expect(event?.occurredAt).toBeTypeOf("string");
      const parsed = new Date(event?.occurredAt ?? "").getTime();
      expect(parsed).toBeGreaterThanOrEqual(before);
      expect(parsed).toBeLessThanOrEqual(after);
    });
  });

  describe("detectUnmodeledFailures", () => {
    it("reports email.failed as a failure ESIray does not model", () => {
      const failures = adapter.detectUnmodeledFailures(
        JSON.stringify({ type: "email.failed", data: { email_id: "abc-123" } }),
        new Headers(),
      );

      expect(failures).toEqual(["email.failed"]);
    });

    it("does not report the progress events Resend sends for every email", () => {
      for (const type of ["email.sent", "email.scheduled", "email.delivery_delayed"]) {
        expect(adapter.detectUnmodeledFailures(JSON.stringify({ type }), new Headers())).toEqual(
          [],
        );
      }
    });

    it("does not report the event types ESIray already models", () => {
      expect(
        adapter.detectUnmodeledFailures(JSON.stringify({ type: "email.delivered" }), new Headers()),
      ).toEqual([]);
    });

    it("returns an empty list for a body that is not JSON", () => {
      expect(adapter.detectUnmodeledFailures("not json", new Headers())).toEqual([]);
    });
  });

  describe("verifyWebhook", () => {
    const SECRET = `whsec_${btoa("resend-adapter-webhook-secret")}`;
    const SVIX_ID = "msg_01hv8t3p9r2q4x7y9z";
    const BODY = JSON.stringify({
      type: "email.delivered",
      created_at: "2026-09-18T10:30:00.000Z",
    });
    const NOW_MS = 1_700_000_000_000;
    const NOW_TS = String(Math.floor(NOW_MS / 1000));

    async function signedHeaders(secret: string, timestamp = NOW_TS): Promise<Headers> {
      const signature = await signStandardWebhooks(SVIX_ID, timestamp, BODY, secret);
      return new Headers({
        "svix-id": SVIX_ID,
        "svix-timestamp": timestamp,
        "svix-signature": signature,
      });
    }

    it("accepts a request signed with the connection secret", async () => {
      const headers = await signedHeaders(SECRET);

      const result = await adapter.verifyWebhook(BODY, headers, SECRET, {
        now: NOW_MS,
      });

      expect(result).toBe(true);
    });

    it("rejects a request signed with a different secret", async () => {
      const headers = await signedHeaders(`whsec_${btoa("attacker-secret")}`);

      const result = await adapter.verifyWebhook(BODY, headers, SECRET, {
        now: NOW_MS,
      });

      expect(result).toBe(false);
    });

    it("rejects when svix headers are missing", async () => {
      const result = await adapter.verifyWebhook(BODY, new Headers(), SECRET, {
        now: NOW_MS,
      });

      expect(result).toBe(false);
    });

    it("rejects a stale timestamp using the injected clock", async () => {
      const staleTs = String(Math.floor(NOW_MS / 1000) - 600);
      const headers = await signedHeaders(SECRET, staleTs);

      const result = await adapter.verifyWebhook(BODY, headers, SECRET, {
        now: NOW_MS,
      });

      expect(result).toBe(false);
    });
  });
});
