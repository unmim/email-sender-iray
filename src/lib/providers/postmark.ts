/**
 * Postmark email provider adapter.
 *
 * Postmark reports send failures inside HTTP 200 bodies via a non-zero
 * ErrorCode, so the body must be checked even on OK responses.
 *
 * API Docs: https://postmarkapp.com/developer/api/email-api
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import { verifySharedSecret } from "@/lib/webhooks/shared-secret";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const SEND_ENDPOINT = "https://api.postmarkapp.com/email";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "1250";

/** Postmark's TypeCode for a hard (permanent) bounce. */
const HARD_BOUNCE_TYPE_CODE = 1;

interface PostmarkResponse {
  MessageID?: string;
  ErrorCode?: number;
  Message?: string;
}

/**
 * Normalizes one Postmark webhook record.
 *
 * Postmark posts one JSON record per event; a message to several recipients
 * produces one record per recipient. A soft bounce (TypeCode 4096) is
 * temporary and must not become a terminal bounce, so it is ignored.
 */
function normalizePostmarkRecord(record: Record<string, unknown>): NormalizedWebhookEvent | null {
  const recordType = String(record.RecordType ?? "");

  let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;
  let occurredAtValue: unknown = null;
  let recipientValue: unknown = null;

  switch (recordType) {
    case "Delivery":
      normalizedType = "delivered";
      occurredAtValue = record.DeliveredAt;
      recipientValue = record.Recipient;
      break;
    case "Bounce": {
      const typeCode = Number(record.TypeCode);
      if (typeCode === HARD_BOUNCE_TYPE_CODE) {
        normalizedType = "bounced";
      } else if (record.Inactive === true) {
        normalizedType = "bounced";
      }
      occurredAtValue = record.BouncedAt;
      recipientValue = record.Email;
      break;
    }
    case "SpamComplaint":
      normalizedType = "complained";
      occurredAtValue = record.BouncedAt;
      recipientValue = record.Email;
      break;
    case "Open":
      normalizedType = "opened";
      occurredAtValue = record.ReceivedAt;
      recipientValue = record.Recipient;
      break;
    case "Click":
      normalizedType = "clicked";
      occurredAtValue = record.ReceivedAt;
      recipientValue = record.Recipient;
      break;
    case "SubscriptionChange":
      if (record.SuppressSending !== true) return null;
      normalizedType = "unsubscribed";
      occurredAtValue = record.ChangedAt;
      recipientValue = record.Recipient;
      break;
    default:
      return null;
  }

  if (!normalizedType) return null;

  const messageId = String(record.MessageID ?? "");
  const recordId = String(record.ID ?? "").trim();

  return {
    providerMessageId: messageId,
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(occurredAtValue),
    recipient: String(recipientValue ?? ""),
    providerEventId: recordId || undefined,
    rawPayload: record,
  };
}

export class PostmarkAdapter implements ProviderAdapter {
  readonly slug = "postmark";
  readonly displayName = "Postmark";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const serverToken = credentials.server_token;
    if (!serverToken) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "Postmark server token not configured",
      };
    }

    const body: Record<string, unknown> = {
      From: params.from,
      To: params.to.join(","),
      Subject: params.subject,
    };

    if (params.htmlBody) body.HtmlBody = params.htmlBody;
    if (params.textBody) body.TextBody = params.textBody;
    if (params.replyTo) body.ReplyTo = params.replyTo;

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(SEND_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Postmark-Server-Token": serverToken,
        },
        body: JSON.stringify(body),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      const data = (await response.json().catch(() => null)) as PostmarkResponse | null;

      if (!response.ok) {
        const detail =
          typeof data?.Message === "string" && data.Message ? data.Message : response.statusText;
        const statusLabel = `HTTP ${response.status}`;
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: `HTTP_${response.status}`,
          errorMessage: detail ? `${statusLabel}: ${detail}` : statusLabel,
        };
      }

      const errorCode = typeof data?.ErrorCode === "number" ? data.ErrorCode : 0;
      if (errorCode !== 0) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: `POSTMARK_${errorCode}`,
          errorMessage:
            typeof data?.Message === "string" && data.Message
              ? data.Message
              : `Postmark rejected the message (ErrorCode ${errorCode})`,
        };
      }

      const messageId = data?.MessageID;
      if (typeof messageId !== "string" || !messageId) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "INVALID_RESPONSE",
          errorMessage: "Postmark response did not contain MessageID",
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
          errorMessage: "Request to Postmark timed out after 10 seconds",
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

  normalizeWebhookEvent(rawPayload: Record<string, unknown>): NormalizedWebhookEvent | null {
    return normalizePostmarkRecord(rawPayload);
  }

  async verifyWebhook(_rawBody: string, headers: Headers, secret: string): Promise<boolean> {
    return verifySharedSecret(headers, secret);
  }
}
