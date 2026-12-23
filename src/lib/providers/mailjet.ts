/**
 * Mailjet email provider adapter (Send API v3.1).
 *
 * Authenticates with HTTP Basic over the public key and private secret.
 * Each Messages entry reports its own Status plus per-recipient IDs.
 *
 * API Docs: https://dev.mailjet.com/docs/email-api/send-api-v31/send-basic-email
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import { splitDisplayName } from "./email-address";
import { verifySharedSecret } from "@/lib/webhooks/shared-secret";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const SEND_ENDPOINT = "https://api.mailjet.com/v3.1/send";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "250";

/**
 * Normalizes one Mailjet event.
 *
 * Mailjet's `bounce` event covers permanent and soft bounces; only a bounce
 * with `hard_bounce: true` is terminal. `blocked` means Mailjet did not send
 * the message (preblocked contact, duplicate campaign entry) and is not an
 * address-level failure.
 */
function normalizeMailjetEvent(event: Record<string, unknown>): NormalizedWebhookEvent | null {
  const eventType = String(event.event ?? "").toLowerCase();

  let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;

  switch (eventType) {
    case "sent":
      normalizedType = "delivered";
      break;
    case "open":
      normalizedType = "opened";
      break;
    case "click":
      normalizedType = "clicked";
      break;
    case "bounce":
      if (event.hard_bounce !== true) return null;
      normalizedType = "bounced";
      break;
    case "spam":
      normalizedType = "complained";
      break;
    case "unsub":
      normalizedType = "unsubscribed";
      break;
    default:
      return null;
  }

  const messageId = event.MessageID === undefined ? "" : String(event.MessageID);
  const legacyId = typeof event.mj_message_id === "string" ? event.mj_message_id : "";

  return {
    providerMessageId: messageId || legacyId,
    providerMessageIds: [messageId, legacyId].filter((id) => id.length > 0),
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(event.time),
    recipient: String(event.email ?? ""),
    rawPayload: event,
  };
}

interface MailjetRecipientResult {
  Email?: string;
  MessageID?: number | string;
  MessageUUID?: string;
}

interface MailjetMessageResult {
  Status?: string;
  Errors?: Array<{ ErrorMessage?: string }>;
  To?: MailjetRecipientResult[];
}

interface MailjetResponse {
  Messages?: MailjetMessageResult[];
}

export class MailjetAdapter implements ProviderAdapter {
  readonly slug = "mailjet";
  readonly displayName = "Mailjet";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    const apiSecret = credentials.api_secret;
    if (!apiKey || !apiSecret) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "Mailjet API key and secret are required",
      };
    }

    const from = splitDisplayName(params.from);
    const message: Record<string, unknown> = {
      From: from.name ? { Email: from.email, Name: from.name } : { Email: from.email },
      To: params.to.map((recipient) => {
        const parsed = splitDisplayName(recipient);
        return parsed.name ? { Email: parsed.email, Name: parsed.name } : { Email: parsed.email };
      }),
      Subject: params.subject,
    };

    if (params.textBody) message.TextPart = params.textBody;
    if (params.htmlBody) message.HTMLPart = params.htmlBody;
    if (params.replyTo) {
      const replyTo = splitDisplayName(params.replyTo);
      message.ReplyTo = replyTo.name
        ? { Email: replyTo.email, Name: replyTo.name }
        : { Email: replyTo.email };
    }

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(SEND_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Basic ${btoa(`${apiKey}:${apiSecret}`)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ Messages: [message] }),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      const data = (await response.json().catch(() => null)) as MailjetResponse | null;
      const sent = data?.Messages?.[0];

      if (!response.ok || !sent || sent.Status !== "success") {
        const errors = Array.isArray(sent?.Errors) ? sent.Errors : [];
        const detail =
          errors
            .map((entry) => (typeof entry.ErrorMessage === "string" ? entry.ErrorMessage : ""))
            .filter(Boolean)
            .join("; ") || response.statusText;
        const statusLabel = `HTTP ${response.status}`;
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: `HTTP_${response.status}`,
          errorMessage: detail ? `${statusLabel}: ${detail}` : statusLabel,
        };
      }

      const firstRecipient = sent.To?.[0];
      const rawId = firstRecipient?.MessageID ?? firstRecipient?.MessageUUID;
      if (rawId === undefined || rawId === null || rawId === "") {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "INVALID_RESPONSE",
          errorMessage: "Mailjet response did not contain a message ID",
        };
      }

      return {
        success: true,
        providerMessageId: String(rawId),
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
          errorMessage: "Request to Mailjet timed out after 10 seconds",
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
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody) as unknown;
    } catch {
      return [];
    }

    const entries = Array.isArray(payload) ? payload : [payload];
    const events: NormalizedWebhookEvent[] = [];

    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const event = normalizeMailjetEvent(entry as Record<string, unknown>);
      if (event) events.push(event);
    }

    return events;
  }

  async verifyWebhook(_rawBody: string, headers: Headers, secret: string): Promise<boolean> {
    return verifySharedSecret(headers, secret);
  }
}
