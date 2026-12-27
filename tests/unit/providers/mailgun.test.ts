import { describe, it, expect, vi, beforeEach } from "vitest";
import { MailgunAdapter } from "@/lib/providers/mailgun";
import { fakeMailgunApiKey } from "../../helpers/fake-keys";

const adapter = new MailgunAdapter();

const CREDENTIALS = { api_key: fakeMailgunApiKey("provider"), domain: "mg.acme.dev" };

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

describe("MailgunAdapter", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  describe("send", () => {
    it("returns CREDENTIALS_MISSING without calling fetch when api_key or domain is absent", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      for (const credentials of [
        {},
        { api_key: CREDENTIALS.api_key },
        { domain: "mg.acme.dev" },
      ] as Record<string, string>[]) {
        const result = await adapter.send(BASE_PARAMS, credentials);
        expect(result.success).toBe(false);
        expect(result.errorCode).toBe("CREDENTIALS_MISSING");
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs multipart form data with Basic auth to the domain messages endpoint", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "<abc@mg.acme.dev>", message: "Queued" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.mailgun.net/v3/mg.acme.dev/messages");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Basic ${btoa(`api:${CREDENTIALS.api_key}`)}`);

      const form = init.body as FormData;
      expect(form).toBeInstanceOf(FormData);
      expect(form.get("from")).toBe("Acme <onboarding@acme.dev>");
      expect(form.getAll("to")).toEqual(["recipient@example.com", "other@example.com"]);
      expect(form.get("subject")).toBe("hello world");
      expect(form.get("html")).toBe("<p>it works!</p>");
    });

    it("honors a custom endpoint and sends text plus Reply-To header", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(okResponse({ id: "<abc@mg.acme.dev>", message: "Queued" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(
        { ...BASE_PARAMS, htmlBody: undefined, textBody: "plain", replyTo: "support@acme.dev" },
        { ...CREDENTIALS, endpoint: "https://api.eu.mailgun.net/" },
      );

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.eu.mailgun.net/v3/mg.acme.dev/messages");

      const form = init.body as FormData;
      expect(form.get("html")).toBeNull();
      expect(form.get("text")).toBe("plain");
      expect(form.get("h:Reply-To")).toBe("support@acme.dev");
    });

    it("returns success with providerMessageId from id", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            okResponse({ id: "<abc@mg.acme.dev>", message: "Queued. Thank you." }),
          ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "<abc@mg.acme.dev>",
        costMicros: "800",
      });
    });

    it("maps HTTP errors to HTTP_* codes with the Mailgun message", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            errorResponse(401, { message: "Invalid private key" }, "Unauthorized"),
          ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_401");
      expect(result.errorMessage).toBe("HTTP 401: Invalid private key");
    });

    it("returns INVALID_RESPONSE when id is missing", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse({ message: "Queued" })));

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
    const SIGNING_KEY = "0123456789abcdef0123456789abcdef";

    function webhookEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        event: "delivered",
        recipient: "recipient@mailgun.com",
        timestamp: 1770146431.658,
        message: { headers: { "message-id": "20260203192030.53383e583ab41f62@mailgun.com" } },
        ...overrides,
      };
    }

    async function signedPayload(payload: Record<string, unknown>): Promise<string> {
      const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(SIGNING_KEY),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const timestamp = String(Math.floor(Date.now() / 1000));
      const token = "e0b5477167110d68991efc6b9f89f0a11066af27834600e123";
      const mac = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(`${timestamp}${token}`),
      );
      const hex = Array.from(new Uint8Array(mac))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");

      return JSON.stringify({
        ...payload,
        signature: { token, timestamp, signature: hex },
      });
    }

    it("normalizes a delivery event", () => {
      const normalized = adapter.normalizeWebhookEvent(webhookEvent());

      expect(normalized?.eventType).toBe("delivered");
      expect(normalized?.providerMessageId).toBe("20260203192030.53383e583ab41f62@mailgun.com");
      expect(normalized?.recipient).toBe("recipient@mailgun.com");
    });

    it("normalizes an opened event", () => {
      expect(adapter.normalizeWebhookEvent(webhookEvent({ event: "opened" }))?.eventType).toBe(
        "opened",
      );
    });

    it("normalizes a clicked event", () => {
      expect(adapter.normalizeWebhookEvent(webhookEvent({ event: "clicked" }))?.eventType).toBe(
        "clicked",
      );
    });

    it("normalizes a complaint", () => {
      expect(adapter.normalizeWebhookEvent(webhookEvent({ event: "complained" }))?.eventType).toBe(
        "complained",
      );
    });

    it("normalizes an unsubscribe", () => {
      expect(
        adapter.normalizeWebhookEvent(webhookEvent({ event: "unsubscribed" }))?.eventType,
      ).toBe("unsubscribed");
    });

    it("normalizes a permanent failure as a bounce", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookEvent({ event: "failed", severity: "permanent" }),
      );

      expect(normalized?.eventType).toBe("bounced");
    });

    it("ignores a temporary failure because Mailgun still retries it", () => {
      const normalized = adapter.normalizeWebhookEvent(
        webhookEvent({ event: "failed", severity: "temporary" }),
      );

      expect(normalized).toBeNull();
    });

    it("reads the event out of the legacy event-data envelope", () => {
      const normalized = adapter.normalizeWebhookEvent({ "event-data": webhookEvent() });

      expect(normalized?.eventType).toBe("delivered");
    });

    it("verifies a signed payload", async () => {
      const body = await signedPayload(webhookEvent());

      await expect(adapter.verifyWebhook(body, new Headers(), SIGNING_KEY)).resolves.toBe(true);
    });

    it("rejects a payload without a signature", async () => {
      await expect(
        adapter.verifyWebhook(JSON.stringify(webhookEvent()), new Headers(), SIGNING_KEY),
      ).resolves.toBe(false);
    });

    it("rejects a payload whose signature does not match", async () => {
      const body = await signedPayload(webhookEvent());
      const tampered = body.replace(/("signature":"[0-9a-f]+)"/, '$1ff"');

      await expect(adapter.verifyWebhook(tampered, new Headers(), SIGNING_KEY)).resolves.toBe(
        false,
      );
    });

    it("agrees with the shared mailgun signature helper", async () => {
      const body = await signedPayload(webhookEvent());
      const payload = JSON.parse(body) as unknown;

      const { verifyMailgunSignature } = await import("@/lib/webhooks/mailgun-signature");
      await expect(verifyMailgunSignature(payload, SIGNING_KEY)).resolves.toBe(true);
    });
  });
});
