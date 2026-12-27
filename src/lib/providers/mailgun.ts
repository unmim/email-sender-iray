/**
 * Mailgun email provider adapter.
 *
 * Mailgun expects multipart form data with HTTP Basic auth (username "api").
 * Custom MIME headers use the h: prefix; the optional endpoint credential
 * selects the EU region base URL.
 *
 * API Docs: https://documentation.mailgun.com/docs/mailgun/api-reference/send/mailgun/messages/post-v3--domain-name--messages
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import type { ProviderDomainRecords } from "@/lib/domain-verification/types";
import { fetchMailgunDomainRecords } from "@/lib/domain-verification/provider-records/mailgun";
import { verifyMailgunSignature } from "@/lib/webhooks/mailgun-signature";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const DEFAULT_ENDPOINT = "https://api.mailgun.net";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "800";

interface MailgunResponse {
  id?: string;
  message?: string;
}

interface MailgunEvent {
  event?: string;
  id?: string;
  timestamp?: number;
  recipient?: string;
  severity?: string;
  reason?: string;
  message?: { headers?: Record<string, string> };
  "delivery-status"?: { "bounce-type"?: string; "retry-seconds"?: number };
}

/**
 * Normalizes one Mailgun event.
 *
 * Mailgun's `failed` event covers both permanent and temporary failures;
 * only a permanent failure is a terminal bounce. A temporary failure carries
 * `severity: "temporary"` (and a retry delay) and is ignored so the message
 * is not marked bounced while Mailgun is still retrying it.
 */
function normalizeMailgunEvent(event: Record<string, unknown>): NormalizedWebhookEvent | null {
  const payload = event as MailgunEvent;
  const eventType = String(payload.event ?? "").toLowerCase();

  let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;

  switch (eventType) {
    case "delivered":
      normalizedType = "delivered";
      break;
    case "opened":
      normalizedType = "opened";
      break;
    case "clicked":
      normalizedType = "clicked";
      break;
    case "failed":
      if (String(payload.severity ?? "").toLowerCase() !== "permanent") return null;
      normalizedType = "bounced";
      break;
    case "complained":
      normalizedType = "complained";
      break;
    case "unsubscribed":
      normalizedType = "unsubscribed";
      break;
    default:
      return null;
  }

  const messageId = String(payload.message?.headers?.["message-id"] ?? "");

  return {
    providerMessageId: messageId,
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(payload.timestamp),
    recipient: String(payload.recipient ?? ""),
    rawPayload: event,
  };
}

/**
 * Mailgun delivers the event fields either at the top level of the payload
 * or inside the legacy `event-data` envelope. Both are accepted.
 */
function extractMailgunEvent(payload: Record<string, unknown>): Record<string, unknown> | null {
  const envelope = payload["event-data"];
  if (envelope && typeof envelope === "object") {
    return envelope as Record<string, unknown>;
  }
  if (typeof payload.event === "string") return payload;
  return null;
}

export class MailgunAdapter implements ProviderAdapter {
  readonly slug = "mailgun";
  readonly displayName = "Mailgun";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    const domain = credentials.domain;
    if (!apiKey || !domain) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "Mailgun API key and domain are required",
      };
    }

    const endpoint = (credentials.endpoint ?? DEFAULT_ENDPOINT).replace(/\/+$/, "");
    const form = new FormData();
    form.append("from", params.from);
    for (const recipient of params.to) {
      form.append("to", recipient);
    }
    form.append("subject", params.subject);
    if (params.htmlBody) form.append("html", params.htmlBody);
    if (params.textBody) form.append("text", params.textBody);
    if (params.replyTo) form.append("h:Reply-To", params.replyTo);

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(`${endpoint}/v3/${domain}/messages`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Basic ${btoa(`api:${apiKey}`)}`,
        },
        body: form,
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      const data = (await response.json().catch(() => null)) as MailgunResponse | null;

      if (!response.ok) {
        const detail =
          typeof data?.message === "string" && data.message ? data.message : response.statusText;
        const statusLabel = `HTTP ${response.status}`;
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: `HTTP_${response.status}`,
          errorMessage: detail ? `${statusLabel}: ${detail}` : statusLabel,
        };
      }

      const messageId = data?.id;
      if (typeof messageId !== "string" || !messageId) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "INVALID_RESPONSE",
          errorMessage: "Mailgun response did not contain an id",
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
          errorMessage: "Request to Mailgun timed out after 10 seconds",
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
    const event = extractMailgunEvent(rawPayload);
    return event ? normalizeMailgunEvent(event) : null;
  }

  async verifyWebhook(
    rawBody: string,
    headers: Headers,
    secret: string,
    options: { now?: number } = {},
  ): Promise<boolean> {
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody) as unknown;
    } catch {
      return false;
    }
    return verifyMailgunSignature(payload, secret, options);
  }

  getDomainVerificationRecords(
    domain: string,
    credentials: Record<string, string>,
  ): Promise<ProviderDomainRecords> {
    return fetchMailgunDomainRecords(domain, credentials);
  }
}
