/**
 * SparkPost email provider adapter (Transmissions API).
 *
 * Authorization carries the raw API key (no Bearer prefix). A 200 response
 * can still accept zero recipients, so the accepted count decides success.
 *
 * API Docs: https://developers.sparkpost.com/api/transmissions
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import { splitDisplayName } from "./email-address";
import { verifySharedSecret } from "@/lib/webhooks/shared-secret";
import { verifyStandardWebhooks } from "@/lib/webhooks/standard-webhooks";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const SEND_ENDPOINT = "https://api.sparkpost.com/api/v1/transmissions";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "900";

interface SparkPostResults {
  total_accepted_recipients?: number;
  total_rejected_recipients?: number;
  id?: string;
}

interface SparkPostResponse {
  results?: SparkPostResults;
  errors?: Array<{ message?: string; code?: string }>;
}

/**
 * Normalizes one legacy SparkPost event (`msys.message_event` or
 * `msys.unsubscribe_event`).
 *
 * A `delay` is a temporary failure and is ignored; a `bounce` is permanent.
 * `policy_rejection` and `generation_failure` mean the message never reached
 * a recipient server, so they are not address-level bounces.
 */
function normalizeSparkPostMsysEvent(
  event: Record<string, unknown>,
): NormalizedWebhookEvent | null {
  const msys = event.msys;
  if (!msys || typeof msys !== "object") return null;

  const container = msys as Record<string, unknown>;
  const messageEvent = container.message_event;
  const unsubscribeEvent = container.unsubscribe_event;

  if (unsubscribeEvent && typeof unsubscribeEvent === "object") {
    const payload = unsubscribeEvent as Record<string, unknown>;
    const eventType = String(payload.type ?? "").toLowerCase();
    if (eventType !== "list_unsubscribe" && eventType !== "link_unsubscribe") return null;

    return {
      providerMessageId: String(payload.message_id ?? ""),
      eventType: "unsubscribed",
      occurredAt: normalizeOccurredAt(payload.timestamp),
      recipient: String(payload.raw_rcpt_to ?? payload.rcpt_to ?? ""),
      rawPayload: event,
    };
  }

  if (!messageEvent || typeof messageEvent !== "object") return null;

  const payload = messageEvent as Record<string, unknown>;
  const eventType = String(payload.type ?? "").toLowerCase();

  let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;

  switch (eventType) {
    case "delivery":
      normalizedType = "delivered";
      break;
    case "bounce":
    case "out_of_band":
      normalizedType = "bounced";
      break;
    case "spam_complaint":
      normalizedType = "complained";
      break;
    case "open":
    case "initial_open":
      normalizedType = "opened";
      break;
    case "click":
    case "amp_click":
      normalizedType = "clicked";
      break;
    default:
      return null;
  }

  const messageId = String(payload.message_id ?? "");
  const transmissionId = String(payload.transmission_id ?? "");

  return {
    providerMessageId: transmissionId || messageId,
    providerMessageIds: [transmissionId, messageId].filter((id) => id.length > 0),
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(payload.timestamp),
    recipient: String(payload.raw_rcpt_to ?? payload.rcpt_to ?? ""),
    rawPayload: event,
  };
}

/**
 * Normalizes one Bird (current SparkPost) Standard Webhooks event.
 */
function normalizeSparkPostStandardEvent(
  event: Record<string, unknown>,
): NormalizedWebhookEvent | null {
  const eventType = String(event.type ?? "").toLowerCase();

  let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;

  switch (eventType) {
    case "email.delivered":
      normalizedType = "delivered";
      break;
    case "email.bounced":
    case "email.out_of_band_bounce":
      normalizedType = "bounced";
      break;
    case "email.complained":
      normalizedType = "complained";
      break;
    case "email.opened":
      normalizedType = "opened";
      break;
    case "email.clicked":
      normalizedType = "clicked";
      break;
    case "email.unsubscribed":
    case "email.list_unsubscribed":
      normalizedType = "unsubscribed";
      break;
    default:
      return null;
  }

  const data = (event.data ?? {}) as Record<string, unknown>;

  return {
    providerMessageId: String(data.email_id ?? ""),
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(event.timestamp),
    recipient: String(data.recipient ?? ""),
    rawPayload: event,
  };
}

export class SparkPostAdapter implements ProviderAdapter {
  readonly slug = "sparkpost";
  readonly displayName = "SparkPost";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    if (!apiKey) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "SparkPost API key not configured",
      };
    }

    const from = splitDisplayName(params.from);
    const content: Record<string, unknown> = {
      from: from.name ? { name: from.name, email: from.email } : from.email,
      subject: params.subject,
    };
    if (params.htmlBody) content.html = params.htmlBody;
    if (params.textBody) content.text = params.textBody;
    if (params.replyTo) content.reply_to = params.replyTo;

    const body = {
      recipients: params.to.map((email) => ({ address: { email } })),
      content,
    };

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(SEND_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      const data = (await response.json().catch(() => null)) as SparkPostResponse | null;

      const results = data?.results;
      const accepted =
        typeof results?.total_accepted_recipients === "number"
          ? results.total_accepted_recipients
          : 0;
      const transmissionId = results?.id;

      // A non-2xx status can still carry accepted recipients (e.g. 422
      // "created, but with validation errors") — those messages WILL be
      // delivered, so the send counts as success to avoid duplicate failover.
      // Accepted recipients prove acceptance even when the transmission id
      // is missing from the body.
      if (accepted > 0) {
        return {
          success: true,
          providerMessageId: typeof transmissionId === "string" ? transmissionId : undefined,
          latencyMs,
          costMicros: COST_MICROS,
        };
      }

      if (!response.ok) {
        const errors = Array.isArray(data?.errors) ? data.errors : [];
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

      // A 2xx whose body could not be parsed says nothing about acceptance —
      // surface it as an unknown-outcome failure (REQUEST_FAILED) so the
      // engine never blindly fails over after a possible acceptance.
      if (data === null) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "REQUEST_FAILED",
          errorMessage: "SparkPost response body could not be parsed",
        };
      }

      return {
        success: false,
        latencyMs,
        costMicros: COST_MICROS,
        errorCode: "ALL_RECIPIENTS_REJECTED",
        errorMessage: "SparkPost accepted none of the recipients",
      };
    } catch (error) {
      const latencyMs = Date.now() - startTime;

      if (error instanceof Error && error.name === "AbortError") {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "TIMEOUT",
          errorMessage: "Request to SparkPost timed out after 10 seconds",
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
      const record = entry as Record<string, unknown>;

      const msysEvent = normalizeSparkPostMsysEvent(record);
      if (msysEvent) {
        events.push(msysEvent);
        continue;
      }

      const standardEvent = normalizeSparkPostStandardEvent(record);
      if (standardEvent) events.push(standardEvent);
    }

    return events;
  }

  async verifyWebhook(
    rawBody: string,
    headers: Headers,
    secret: string,
    options: { now?: number } = {},
  ): Promise<boolean> {
    const standard = await verifyStandardWebhooks(
      rawBody,
      {
        id: headers.get("webhook-id"),
        timestamp: headers.get("webhook-timestamp"),
        signature: headers.get("webhook-signature"),
      },
      secret,
      options,
    );
    if (standard) return true;

    return verifySharedSecret(headers, secret);
  }
}
