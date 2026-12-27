/**
 * Amazon SES email provider adapter (API v2, Simple message).
 *
 * Signs requests with Signature Version 4 over WebCrypto (HMAC-SHA256 key
 * chain) — no AWS SDK, zero pnpm dependencies.
 *
 * API Docs: https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html
 * Signing: https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv.html
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import type { ProviderDomainRecords } from "@/lib/domain-verification/types";
import { fetchSesDomainRecords } from "@/lib/domain-verification/provider-records/amazon-ses";
import { signSigV4Request } from "./amazon-ses-sigv4";
import { verifySnsEnvelope, type SnsEnvelope } from "@/lib/webhooks/sns";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "100";
const SES_SERVICE = "ses";
const SES_PATH = "/v2/email/outbound-emails";

interface SesEvent {
  eventType?: string;
  notificationType?: string;
  mail?: { messageId?: string; timestamp?: string };
  delivery?: { timestamp?: string; recipients?: string[] };
  bounce?: {
    timestamp?: string;
    bounceType?: string;
    bouncedRecipients?: Array<{ emailAddress?: string }>;
  };
  complaint?: { timestamp?: string; complainedRecipients?: Array<{ emailAddress?: string }> };
  open?: { timestamp?: string };
  click?: { timestamp?: string };
  deliveryDelay?: { timestamp?: string; delayedRecipients?: Array<{ emailAddress?: string }> };
}

/**
 * Normalizes one Amazon SES event published to SNS.
 *
 * A `Bounce` with `bounceType: "Transient"` means SES exhausted its retries
 * for that attempt, not that the address is permanently invalid, so only a
 * permanent bounce becomes a terminal bounce. `DeliveryDelay` and `Reject`
 * are ignored — neither is an address-level failure.
 *
 * The SNS notification id is the identity of the event: AWS documents it as
 * "a universally unique identifier, unique for each notification published",
 * and it is reused when SNS retries the delivery.
 */
function normalizeSesEvent(
  event: SesEvent,
  providerEventId?: string,
): NormalizedWebhookEvent | null {
  const eventType = String(event.eventType ?? event.notificationType ?? "");

  let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;
  let occurredAtValue: unknown = null;
  let recipientValue: unknown = "";

  switch (eventType) {
    case "Delivery":
      normalizedType = "delivered";
      occurredAtValue = event.delivery?.timestamp;
      recipientValue = event.delivery?.recipients?.[0] ?? "";
      break;
    case "Bounce":
      if (event.bounce?.bounceType !== "Permanent") return null;
      normalizedType = "bounced";
      occurredAtValue = event.bounce?.timestamp;
      recipientValue = event.bounce?.bouncedRecipients?.[0]?.emailAddress ?? "";
      break;
    case "Complaint":
      normalizedType = "complained";
      occurredAtValue = event.complaint?.timestamp;
      recipientValue = event.complaint?.complainedRecipients?.[0]?.emailAddress ?? "";
      break;
    case "Open":
      normalizedType = "opened";
      occurredAtValue = event.open?.timestamp;
      break;
    case "Click":
      normalizedType = "clicked";
      occurredAtValue = event.click?.timestamp;
      break;
    default:
      return null;
  }

  const messageId = String(event.mail?.messageId ?? "");

  return {
    providerMessageId: messageId,
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(occurredAtValue ?? event.mail?.timestamp),
    recipient: String(recipientValue ?? ""),
    providerEventId,
    rawPayload: event as unknown as Record<string, unknown>,
  };
}

/**
 * Parses the SNS envelope and the SES event it carries.
 */
function parseSesEvents(rawBody: string): NormalizedWebhookEvent[] {
  let envelope: unknown;
  try {
    envelope = JSON.parse(rawBody) as unknown;
  } catch {
    return [];
  }

  if (!envelope || typeof envelope !== "object") return [];

  const snsEnvelope = envelope as Partial<SnsEnvelope>;
  const message = snsEnvelope.Message;
  if (typeof message !== "string") return [];

  let event: unknown;
  try {
    event = JSON.parse(message) as unknown;
  } catch {
    return [];
  }

  if (!event || typeof event !== "object") return [];

  const notificationId =
    typeof snsEnvelope.MessageId === "string" && snsEnvelope.MessageId.trim()
      ? snsEnvelope.MessageId.trim()
      : undefined;

  const normalized = normalizeSesEvent(event as SesEvent, notificationId);
  return normalized ? [normalized] : [];
}

export type { SigV4Authorization, SigV4Request } from "./amazon-ses-sigv4";
export { signSigV4Request } from "./amazon-ses-sigv4";

function toAmzDate(now: Date): string {
  return `${now.toISOString().replace(/[-:]/g, "").split(".")[0]}Z`;
}

interface SesSuccessResponse {
  MessageId?: string;
}

interface SesErrorResponse {
  message?: string;
}

export class AmazonSesAdapter implements ProviderAdapter {
  readonly slug = "amazon-ses";
  readonly displayName = "Amazon SES";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const accessKey = credentials.access_key;
    const secretKey = credentials.secret_key;
    const region = credentials.region;
    if (!accessKey || !secretKey || !region) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "Amazon SES access key, secret key and region are required",
      };
    }

    const content: Record<string, unknown> = {
      Subject: { Data: params.subject },
      Body: {},
    };
    const simpleBody = content.Body as Record<string, unknown>;
    if (params.htmlBody) simpleBody.Html = { Data: params.htmlBody };
    if (params.textBody) simpleBody.Text = { Data: params.textBody };

    const payload = JSON.stringify({
      FromEmailAddress: params.from,
      Destination: { ToAddresses: params.to },
      Content: { Simple: content },
      ...(params.replyTo ? { ReplyToAddresses: [params.replyTo] } : {}),
    });

    const host = `email.${region}.amazonaws.com`;
    const amzDate = toAmzDate(new Date());
    const { authorization, payloadHash } = await signSigV4Request({
      method: "POST",
      host,
      path: SES_PATH,
      payload,
      region,
      service: SES_SERVICE,
      accessKey,
      secretKey,
      amzDate,
    });

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(`https://${host}${SES_PATH}`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "X-Amz-Date": amzDate,
          "X-Amz-Content-Sha256": payloadHash,
          Authorization: authorization,
        },
        body: payload,
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as SesErrorResponse | null;
        const detail =
          typeof errorBody?.message === "string" && errorBody.message
            ? errorBody.message
            : response.statusText;
        const statusLabel = `HTTP ${response.status}`;
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: `HTTP_${response.status}`,
          errorMessage: detail ? `${statusLabel}: ${detail}` : statusLabel,
        };
      }

      const data = (await response.json().catch(() => null)) as SesSuccessResponse | null;
      const messageId = data?.MessageId;
      if (typeof messageId !== "string" || !messageId) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "INVALID_RESPONSE",
          errorMessage: "Amazon SES response did not contain MessageId",
        };
      }

      return {
        success: true,
        providerMessageId: messageId,
        latencyMs,
        costMicros: COST_MICROS,
      };
    } catch (error) {
      const latencyMs = Date.now() - startTime;

      if (error instanceof Error && error.name === "AbortError") {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "TIMEOUT",
          errorMessage: "Request to Amazon SES timed out after 10 seconds",
        };
      }

      return {
        success: false,
        latencyMs,
        costMicros: COST_MICROS,
        errorCode: "REQUEST_FAILED",
        errorMessage: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  normalizeWebhookEvents(rawBody: string): NormalizedWebhookEvent[] {
    return parseSesEvents(rawBody);
  }

  async verifyWebhook(
    rawBody: string,
    _headers: Headers,
    secret: string,
    options: { now?: number } = {},
  ): Promise<boolean> {
    let envelope: unknown;
    try {
      envelope = JSON.parse(rawBody) as unknown;
    } catch {
      return false;
    }

    if (!envelope || typeof envelope !== "object") return false;

    const snsEnvelope = envelope as SnsEnvelope;
    if (!snsEnvelope.TopicArn || snsEnvelope.TopicArn !== secret) return false;

    return verifySnsEnvelope(snsEnvelope, options);
  }

  getDomainVerificationRecords(
    domain: string,
    credentials: Record<string, string>,
  ): Promise<ProviderDomainRecords> {
    return fetchSesDomainRecords(domain, credentials);
  }
}
