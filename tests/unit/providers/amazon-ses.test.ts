import { describe, it, expect, vi, beforeEach } from "vitest";
import { AmazonSesAdapter, signSigV4Request } from "@/lib/providers/amazon-ses";
import { fakeAwsAccessKeyId, fakeAwsSecretAccessKey } from "../../helpers/fake-keys";

const adapter = new AmazonSesAdapter();

const ACCESS_KEY = fakeAwsAccessKeyId("ses");
const SECRET_KEY = fakeAwsSecretAccessKey("ses");

const CREDENTIALS = {
  access_key: ACCESS_KEY,
  secret_key: SECRET_KEY,
  region: "eu-west-1",
};

const BASE_PARAMS = {
  from: "Acme <onboarding@acme.dev>",
  to: ["recipient@example.com"],
  subject: "hello world",
  htmlBody: "<p>it works!</p>",
  textBody: "it works!",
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

describe("AmazonSesAdapter", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  describe("send", () => {
    it("returns CREDENTIALS_MISSING without calling fetch when any credential is absent", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      for (const credentials of [
        {},
        { access_key: "x", secret_key: "y" },
        { access_key: "x", region: "eu-west-1" },
        { secret_key: "y", region: "eu-west-1" },
      ] as Record<string, string>[]) {
        const result = await adapter.send(BASE_PARAMS, credentials);
        expect(result.success).toBe(false);
        expect(result.errorCode).toBe("CREDENTIALS_MISSING");
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POSTs a SigV4-signed Simple message to the regional SES endpoint", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ MessageId: "ses-msg-123" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails");
      expect(init.method).toBe("POST");

      const headers = init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBe("application/json");
      expect(headers["X-Amz-Date"]).toMatch(/^\d{8}T\d{6}Z$/);
      expect(headers["X-Amz-Content-Sha256"]).toMatch(/^[0-9a-f]{64}$/);
      expect(headers.Authorization).toMatch(
        new RegExp(
          `^AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/\\d{8}/eu-west-1/ses/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$`,
        ),
      );

      const body = JSON.parse(init.body as string);
      expect(body).toEqual({
        FromEmailAddress: "Acme <onboarding@acme.dev>",
        Destination: { ToAddresses: ["recipient@example.com"] },
        Content: {
          Simple: {
            Subject: { Data: "hello world" },
            Body: {
              Html: { Data: "<p>it works!</p>" },
              Text: { Data: "it works!" },
            },
          },
        },
      });
    });

    it("sends ReplyToAddresses when replyTo is provided", async () => {
      const fetchMock = vi.fn().mockResolvedValue(okResponse({ MessageId: "ses-msg-123" }));
      vi.stubGlobal("fetch", fetchMock);

      await adapter.send({ ...BASE_PARAMS, replyTo: "support@acme.dev" }, CREDENTIALS);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(body.ReplyToAddresses).toEqual(["support@acme.dev"]);
    });

    it("returns success with providerMessageId from MessageId", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse({ MessageId: "ses-msg-123" })));

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result).toMatchObject({
        success: true,
        providerMessageId: "ses-msg-123",
        costMicros: "100",
      });
      expect(typeof result.latencyMs).toBe("number");
    });

    it("maps SES HTTP errors to HTTP_* codes with the service message", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            errorResponse(400, { message: "Missing required header" }, "Bad Request"),
          ),
      );

      const result = await adapter.send(BASE_PARAMS, CREDENTIALS);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe("HTTP_400");
      expect(result.errorMessage).toBe("HTTP 400: Missing required header");
    });

    it("returns INVALID_RESPONSE when MessageId is missing", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse({})));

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
      expect(result.errorMessage).toBe("boom");
    });
  });

  describe("signSigV4Request", () => {
    const BASE_REQUEST = {
      method: "POST",
      host: "email.eu-west-1.amazonaws.com",
      path: "/v2/email/outbound-emails",
      payload: '{"hello":"world"}',
      region: "eu-west-1",
      service: "ses",
      accessKey: ACCESS_KEY,
      secretKey: SECRET_KEY,
      amzDate: "20240115T120000Z",
    };

    it("builds the exact credential scope and signed headers", async () => {
      const { authorization } = await signSigV4Request(BASE_REQUEST);

      expect(authorization).toMatch(
        new RegExp(
          `^AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/20240115/eu-west-1/ses/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$`,
        ),
      );
    });

    it("is deterministic for the same inputs and binds the payload and secret", async () => {
      const first = await signSigV4Request(BASE_REQUEST);
      const second = await signSigV4Request(BASE_REQUEST);
      const otherSecret = await signSigV4Request({
        ...BASE_REQUEST,
        secretKey: "different-secret",
      });
      const otherPayload = await signSigV4Request({
        ...BASE_REQUEST,
        payload: '{"hello":"mars"}',
      });

      expect(second.authorization).toBe(first.authorization);
      expect(otherSecret.authorization).not.toBe(first.authorization);
      expect(otherPayload.authorization).not.toBe(first.authorization);
      expect(first.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it("omits the content-type header for a bodyless GET request", async () => {
      const { authorization, payloadHash } = await signSigV4Request({
        ...BASE_REQUEST,
        method: "GET",
        path: "/v2/email/identities/example.com",
        payload: "",
        contentType: null,
      });

      expect(authorization).toMatch(
        /SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
      );
      expect(payloadHash).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    });
  });

  describe("webhook receiver", () => {
    const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:ses-events";

    function snsEnvelope(message: unknown): string {
      return JSON.stringify({
        Type: "Notification",
        MessageId: "22b80b92-fdea-4c2c-8f9d-bdfb0c7bf324",
        TopicArn: TOPIC_ARN,
        Message: JSON.stringify(message),
        Timestamp: "2026-11-15T12:00:00.000Z",
      });
    }

    function sesWebhookEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        eventType: "Delivery",
        mail: {
          timestamp: "2016-10-19T23:20:52.240Z",
          messageId: "EXAMPLE7c191be45-e9aedb9a-02f9-4d12-a87d-dd0099a07f8a-000000",
          destination: ["recipient@example.com"],
        },
        delivery: {
          timestamp: "2016-10-19T23:21:04.133Z",
          recipients: ["recipient@example.com"],
          smtpResponse: "250 2.6.0 Message received",
        },
        ...overrides,
      };
    }

    it("normalizes a delivery event from the SNS envelope", () => {
      const normalized = adapter.normalizeWebhookEvents(snsEnvelope(sesWebhookEvent()))[0];

      expect(normalized?.eventType).toBe("delivered");
      expect(normalized?.providerMessageId).toBe(
        "EXAMPLE7c191be45-e9aedb9a-02f9-4d12-a87d-dd0099a07f8a-000000",
      );
      expect(normalized?.recipient).toBe("recipient@example.com");
      expect(normalized?.occurredAt).toBe("2016-10-19T23:21:04.133Z");
    });

    it("normalizes a permanent bounce", () => {
      const normalized = adapter.normalizeWebhookEvents(
        snsEnvelope(
          sesWebhookEvent({
            eventType: "Bounce",
            bounce: {
              timestamp: "2016-10-19T23:21:04.133Z",
              bounceType: "Permanent",
              bouncedRecipients: [{ emailAddress: "bounced@example.com" }],
            },
          }),
        ),
      )[0];

      expect(normalized?.eventType).toBe("bounced");
      expect(normalized?.recipient).toBe("bounced@example.com");
    });

    it("ignores a transient bounce because the address is not permanently invalid", () => {
      const events = adapter.normalizeWebhookEvents(
        snsEnvelope(
          sesWebhookEvent({
            eventType: "Bounce",
            bounce: { timestamp: "2016-10-19T23:21:04.133Z", bounceType: "Transient" },
          }),
        ),
      );

      expect(events).toEqual([]);
    });

    it("normalizes a complaint", () => {
      const normalized = adapter.normalizeWebhookEvents(
        snsEnvelope(
          sesWebhookEvent({
            eventType: "Complaint",
            complaint: {
              timestamp: "2016-10-19T23:21:04.133Z",
              complainedRecipients: [{ emailAddress: "complainer@example.com" }],
            },
          }),
        ),
      )[0];

      expect(normalized?.eventType).toBe("complained");
      expect(normalized?.recipient).toBe("complainer@example.com");
    });

    it("normalizes an open event", () => {
      const normalized = adapter.normalizeWebhookEvents(
        snsEnvelope(
          sesWebhookEvent({ eventType: "Open", open: { timestamp: "2016-10-19T23:21:04.133Z" } }),
        ),
      )[0];

      expect(normalized?.eventType).toBe("opened");
    });

    it("ignores a delivery delay because it is temporary", () => {
      const events = adapter.normalizeWebhookEvents(
        snsEnvelope(sesWebhookEvent({ eventType: "DeliveryDelay" })),
      );

      expect(events).toEqual([]);
    });

    it("ignores a reject because no delivery was attempted", () => {
      const events = adapter.normalizeWebhookEvents(
        snsEnvelope(sesWebhookEvent({ eventType: "Reject" })),
      );

      expect(events).toEqual([]);
    });

    it("returns no events when the SNS message is not valid JSON", () => {
      const body = JSON.stringify({
        Type: "Notification",
        Message: "not json",
        TopicArn: TOPIC_ARN,
      });

      expect(adapter.normalizeWebhookEvents(body)).toEqual([]);
    });

    it("rejects an envelope from another topic", async () => {
      await expect(
        adapter.verifyWebhook(
          snsEnvelope(sesWebhookEvent()),
          new Headers(),
          "arn:aws:sns:us-east-1:1:other",
        ),
      ).resolves.toBe(false);
    });

    it("rejects a body that is not JSON", async () => {
      await expect(adapter.verifyWebhook("not json", new Headers(), TOPIC_ARN)).resolves.toBe(
        false,
      );
    });

    it("rejects a body that is not an object", async () => {
      await expect(
        adapter.verifyWebhook(JSON.stringify("a string"), new Headers(), TOPIC_ARN),
      ).resolves.toBe(false);
    });

    it("rejects an envelope without a topic", async () => {
      const body = JSON.stringify({ Type: "Notification", Message: "{}" });

      await expect(adapter.verifyWebhook(body, new Headers(), TOPIC_ARN)).resolves.toBe(false);
    });
  });
});
