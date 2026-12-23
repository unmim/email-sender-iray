/**
 * SMTP2GO email provider adapter.
 *
 * SMTP2GO provides an email sending API with a free tier of 1,000
 * emails/month.
 *
 * API Docs: https://developers.smtp2go.com/reference/email-send
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import { verifySharedSecret } from "@/lib/webhooks/shared-secret";
import { parseFormBody } from "@/lib/webhooks/form-body";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const SEND_ENDPOINT = "https://api.smtp2go.com/v3/email/send";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "1000";

interface Smtp2GoResponse {
  error_code?: string;
  error_description?: string;
  data?: { email_id?: string };
}

/**
 * Normalizes one SMTP2GO webhook event, or null if it cannot be mapped.
 *
 * SMTP2GO documents these event names: processed, delivered, open, click,
 * bounce, spam, unsubscribe, resubscribe and reject. A bounce carries a
 * `bounce` field of "hard" or "soft"; a soft bounce is temporary and must
 * not become a terminal bounce, so it is ignored. A `reject` means the
 * message was refused before a delivery attempt (suppressed recipient,
 * unverified sender, sandboxed API key) and is not an address-level failure.
 */
function normalizeSingleEvent(event: Record<string, unknown>): NormalizedWebhookEvent | null {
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
      if (String(event.bounce ?? "").toLowerCase() === "soft") return null;
      normalizedType = "bounced";
      break;
    case "spam":
      normalizedType = "complained";
      break;
    case "unsubscribe":
      normalizedType = "unsubscribed";
      break;
    default:
      return null;
  }

  const emailId = String(event.email_id ?? "");
  const messageId = String(event["message-id"] ?? "");

  return {
    providerMessageId: emailId || messageId,
    providerMessageIds: [emailId, messageId].filter((id) => id.length > 0),
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(event.time),
    recipient: String(event.rcpt ?? ""),
    rawPayload: event,
  };
}

/**
 * Normalizes the raw webhook body.
 *
 * SMTP2GO lets the customer choose the webhook payload format, so both
 * `application/json` and `application/x-www-form-urlencoded` deliveries must
 * be accepted. A JSON body is either one event object or `{ events: [...] }`;
 * a form body carries exactly one event.
 */
function parseWebhookEvents(rawBody: string, headers: Headers): NormalizedWebhookEvent[] {
  const contentType = (headers.get("content-type") ?? "").toLowerCase();
  const trimmed = rawBody.trimStart();
  const looksJson =
    contentType.includes("application/json") || trimmed.startsWith("{") || trimmed.startsWith("[");

  if (!looksJson) {
    const fields = Object.fromEntries(parseFormBody(rawBody));
    const event = normalizeSingleEvent(fields);
    return event ? [event] : [];
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody) as unknown;
  } catch {
    return [];
  }

  if (!payload || typeof payload !== "object") return [];

  const record = payload as Record<string, unknown>;
  const entries = Array.isArray(payload)
    ? payload
    : Array.isArray(record.events)
      ? (record.events as unknown[])
      : [record];

  const events: NormalizedWebhookEvent[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const event = normalizeSingleEvent(entry as Record<string, unknown>);
    if (event) events.push(event);
  }

  return events;
}

export class Smtp2GoAdapter implements ProviderAdapter {
  readonly slug = "smtp2go";
  readonly displayName = "SMTP2GO";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    if (!apiKey) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "SMTP2GO API key not configured",
      };
    }

    const body: Record<string, unknown> = {
      sender: params.from,
      to: params.to,
      subject: params.subject,
    };

    if (params.htmlBody) body.html_body = params.htmlBody;
    if (params.textBody) body.text_body = params.textBody;
    // SMTP2GO's /email/send endpoint has no `reply_to` field — the documented
    // way to set a Reply-To is a custom header (the API reference states it
    // explicitly: "a Reply-To email can be specified here, with header
    // Reply-To and value name@example.com"). Sending an unknown field drops
    // the reply-to address for every SMTP2GO send.
    if (params.replyTo) {
      body.custom_headers = [{ header: "Reply-To", value: params.replyTo }];
    }

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(SEND_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "X-Smtp2go-Api-Key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      const data = (await response.json().catch(() => null)) as Smtp2GoResponse | null;

      // SMTP2GO sometimes reports failures with HTTP 200 plus a non-empty
      // error_code, so the body must be checked even on OK responses.
      const errorCode =
        typeof data?.error_code === "string" && data.error_code ? data.error_code : "";
      const errorDescription =
        typeof data?.error_description === "string" ? data.error_description : "";

      if (!response.ok || errorCode) {
        const statusLabel = `HTTP ${response.status}`;
        const detail = errorDescription || response.statusText;
        const errorMessage = detail ? `${statusLabel}: ${detail}` : statusLabel;

        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: errorCode || `HTTP_${response.status}`,
          errorMessage,
        };
      }

      const emailId = data?.data?.email_id;
      if (typeof emailId !== "string" || !emailId) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "INVALID_RESPONSE",
          errorMessage: "SMTP2GO response did not contain data.email_id",
        };
      }

      return {
        success: true,
        providerMessageId: emailId,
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
          errorMessage: "Request to SMTP2GO timed out after 10 seconds",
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
    const events = Array.isArray(rawPayload.events)
      ? (rawPayload.events as Record<string, unknown>[])
      : [rawPayload];

    const firstEvent = events[0];
    return firstEvent ? normalizeSingleEvent(firstEvent) : null;
  }

  normalizeWebhookEvents(rawBody: string, headers: Headers): NormalizedWebhookEvent[] {
    return parseWebhookEvents(rawBody, headers);
  }

  async verifyWebhook(_rawBody: string, headers: Headers, secret: string): Promise<boolean> {
    return verifySharedSecret(headers, secret);
  }
}
