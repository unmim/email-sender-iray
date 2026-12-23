/**
 * SendGrid email provider adapter (Web API v3).
 *
 * A 202 Accepted response carries an empty body, so success has no message
 * ID unless the x-message-id response header is present.
 *
 * API Docs: https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import type { ProviderDomainRecords } from "@/lib/domain-verification/types";
import { fetchSendGridDomainRecords } from "@/lib/domain-verification/provider-records/sendgrid";
import { splitDisplayName } from "./email-address";
import { verifySendGridSignature } from "@/lib/webhooks/sendgrid-signature";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const SEND_ENDPOINT = "https://api.sendgrid.com/v3/mail/send";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "900";

interface SendGridError {
  message?: string;
  field?: string;
}

interface SendGridErrorResponse {
  errors?: SendGridError[];
}

/**
 * The correlation candidates for one SendGrid event.
 *
 * The send API returns the `x-message-id` response header (for example
 * `3CictmYXRcyZrrpy6Scw0w`), but every webhook event reports `sg_message_id`
 * (for example `3CictmYXRcyZrrpy6Scw0w.filter0454p1iad2-22931-5D51CA44-3.0`).
 * Twilio appends the processing suffix after the send, so the two values are
 * never byte-equal and an exact comparison never correlates.
 *
 * Twilio documents the same relationship and recommends correlating with a
 * trailing-wildcard match. ESIray correlates on exact values only, so the
 * segment before the first dot is offered as an extra candidate: for a v3
 * Mail Send (the only send path ESIray uses) the `x-message-id` is a dot-free
 * token and therefore always that first segment.
 */
function sendGridCorrelationCandidates(sgMessageId: string): string[] {
  const trimmed = sgMessageId.trim();
  if (!trimmed) return [];

  const [firstSegment] = trimmed.split(".");
  if (!firstSegment || firstSegment === trimmed) return [trimmed];
  return [firstSegment];
}

/**
 * Normalizes one SendGrid event-webhook entry.
 *
 * SendGrid posts a JSON array of events. A `bounce` entry is permanent when
 * its `type` is "bounce"; `type: "blocked"` is a temporary block and must not
 * become a terminal bounce. `dropped` means no delivery was attempted.
 */
function normalizeSendGridEvent(event: Record<string, unknown>): NormalizedWebhookEvent | null {
  const eventType = String(event.event ?? "").toLowerCase();

  let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;

  switch (eventType) {
    case "delivered":
      normalizedType = "delivered";
      break;
    case "open":
      normalizedType = "opened";
      break;
    case "click":
      normalizedType = "clicked";
      break;
    case "bounce":
      if (String(event.type ?? "").toLowerCase() !== "bounce") return null;
      normalizedType = "bounced";
      break;
    case "spamreport":
      normalizedType = "complained";
      break;
    case "unsubscribe":
    case "group_unsubscribe":
      normalizedType = "unsubscribed";
      break;
    default:
      return null;
  }

  const messageId = String(event.sg_message_id ?? "");
  const smtpId = String(event["smtp-id"] ?? "");
  const eventId = String(event.sg_event_id ?? "").trim();

  return {
    providerMessageId: messageId.trim(),
    providerMessageIds: [...sendGridCorrelationCandidates(messageId), smtpId.trim()].filter(
      (id) => id.length > 0,
    ),
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(event.timestamp),
    recipient: String(event.email ?? ""),
    providerEventId: eventId || undefined,
    rawPayload: event,
  };
}

export class SendGridAdapter implements ProviderAdapter {
  readonly slug = "sendgrid";
  readonly displayName = "SendGrid";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    if (!apiKey) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "SendGrid API key not configured",
      };
    }

    const from = splitDisplayName(params.from);
    const content: Array<{ type: string; value: string }> = [];
    if (params.textBody) content.push({ type: "text/plain", value: params.textBody });
    if (params.htmlBody) content.push({ type: "text/html", value: params.htmlBody });

    const body: Record<string, unknown> = {
      personalizations: [
        {
          to: params.to.map((recipient) => {
            const parsed = splitDisplayName(recipient);
            return parsed.name
              ? { email: parsed.email, name: parsed.name }
              : { email: parsed.email };
          }),
          subject: params.subject,
        },
      ],
      from: from.name ? { email: from.email, name: from.name } : { email: from.email },
      subject: params.subject,
      content,
    };

    if (params.replyTo) {
      const replyTo = splitDisplayName(params.replyTo);
      body.reply_to = replyTo.name
        ? { email: replyTo.email, name: replyTo.name }
        : { email: replyTo.email };
    }

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(SEND_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as SendGridErrorResponse | null;
        const errors = Array.isArray(errorBody?.errors) ? errorBody.errors : [];
        const detail =
          errors
            .map((entry) => (typeof entry.message === "string" ? entry.message : ""))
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

      const result: SendResult = {
        success: true,
        latencyMs,
        costMicros: COST_MICROS,
      };
      const messageId = response.headers.get("x-message-id");
      if (messageId) {
        result.providerMessageId = messageId;
      }
      return result;
    } catch (error) {
      const latencyMs = Date.now() - startTime;

      if (error instanceof Error && error.name === "AbortError") {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "TIMEOUT",
          errorMessage: "Request to SendGrid timed out after 10 seconds",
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
      const event = normalizeSendGridEvent(entry as Record<string, unknown>);
      if (event) events.push(event);
    }

    return events;
  }

  async verifyWebhook(rawBody: string, headers: Headers, secret: string): Promise<boolean> {
    return verifySendGridSignature(rawBody, headers, secret);
  }

  getDomainVerificationRecords(
    domain: string,
    credentials: Record<string, string>,
  ): Promise<ProviderDomainRecords> {
    return fetchSendGridDomainRecords(domain, credentials);
  }
}
