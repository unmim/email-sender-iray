/**
 * Mandrill (Mailchimp Transactional) email provider adapter.
 *
 * The API key travels inside the JSON body, not a header. Each recipient
 * reports its own status, so the send succeeds when at least one recipient
 * is sent or queued.
 *
 * API Docs: https://mandrillapp.com/api/docs/messages.php.html
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import { splitDisplayName } from "./email-address";
import { verifyMandrillSignature } from "@/lib/webhooks/mandrill-signature";
import { parseFormBody } from "@/lib/webhooks/form-body";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

const SEND_ENDPOINT = "https://mandrillapp.com/api/1.0/messages/send.json";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "2000";

/**
 * Normalizes one Mandrill webhook event.
 *
 * `hard_bounce` is permanent; `soft_bounce` and `deferral` are temporary and
 * are ignored. `reject` means the message was refused before a delivery
 * attempt and is not an address-level failure.
 */
function normalizeMandrillEvent(event: Record<string, unknown>): NormalizedWebhookEvent | null {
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
    case "hard_bounce":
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

  const message = (event.msg ?? {}) as Record<string, unknown>;

  return {
    providerMessageId: String(message._id ?? event._id ?? ""),
    eventType: normalizedType,
    occurredAt: normalizeOccurredAt(event.ts),
    recipient: String(message.email ?? ""),
    rawPayload: event,
  };
}

/**
 * Parses the `mandrill_events` form field into normalized events.
 */
function parseMandrillEvents(rawBody: string): NormalizedWebhookEvent[] {
  const field = parseFormBody(rawBody).find(([key]) => key === "mandrill_events");
  if (!field) return [];

  let decoded: unknown;
  try {
    decoded = JSON.parse(field[1]) as unknown;
  } catch {
    return [];
  }

  const entries = Array.isArray(decoded) ? decoded : [decoded];
  const events: NormalizedWebhookEvent[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const event = normalizeMandrillEvent(entry as Record<string, unknown>);
    if (event) events.push(event);
  }

  return events;
}

/**
 * The URL Mandrill signs is the one registered in Mailchimp, which may
 * differ from the URL the Worker observes (scheme, host or trailing slash).
 * Every plausible candidate is tried.
 */
function registeredUrlCandidates(requestUrl: string | undefined): string[] {
  if (!requestUrl) return [];

  const candidates = new Set<string>();
  candidates.add(requestUrl);

  try {
    const parsed = new URL(requestUrl);
    candidates.add(`${parsed.origin}${parsed.pathname}`);
    candidates.add(`${parsed.origin}${parsed.pathname}${parsed.search}`);
  } catch {
    return [...candidates];
  }

  return [...candidates];
}

interface MandrillRecipientResult {
  email?: string;
  status?: string;
  _id?: string;
  reject_reason?: string | null;
}

interface MandrillErrorEnvelope {
  status?: string;
  name?: string;
  message?: string;
}

export class MandrillAdapter implements ProviderAdapter {
  readonly slug = "mandrill";
  readonly displayName = "Mandrill";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    if (!apiKey) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "Mandrill API key not configured",
      };
    }

    const from = splitDisplayName(params.from);
    const message: Record<string, unknown> = {
      from_email: from.email,
      to: params.to.map((recipient) => {
        const parsed = splitDisplayName(recipient);
        return parsed.name
          ? { email: parsed.email, name: parsed.name, type: "to" }
          : { email: parsed.email, type: "to" };
      }),
      subject: params.subject,
    };
    if (from.name) message.from_name = from.name;
    if (params.htmlBody) message.html = params.htmlBody;
    if (params.textBody) message.text = params.textBody;
    if (params.replyTo) message.headers = { "Reply-To": params.replyTo };

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(SEND_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ key: apiKey, message }),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        const envelope = (await response.json().catch(() => null)) as MandrillErrorEnvelope | null;
        const detail =
          typeof envelope?.message === "string" && envelope.message
            ? `${envelope.name ?? "error"}: ${envelope.message}`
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

      const results = (await response.json().catch(() => null)) as MandrillRecipientResult[] | null;
      if (!Array.isArray(results) || results.length === 0) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "INVALID_RESPONSE",
          errorMessage: "Mandrill response did not contain recipient results",
        };
      }

      const accepted = results.filter(
        (entry) => entry.status === "sent" || entry.status === "queued",
      );
      if (accepted.length === 0) {
        const reasons = results
          .map((entry) =>
            typeof entry.reject_reason === "string" && entry.reject_reason
              ? `${entry.email ?? "unknown"}: ${entry.reject_reason}`
              : null,
          )
          .filter((reason): reason is string => reason !== null);
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "ALL_RECIPIENTS_REJECTED",
          errorMessage: reasons.length
            ? `Mandrill rejected all recipients: ${reasons.join("; ")}`
            : "Mandrill rejected all recipients",
        };
      }

      const firstAccepted = accepted[0];
      const rawId = firstAccepted?._id;
      if (typeof rawId !== "string" || !rawId) {
        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode: "INVALID_RESPONSE",
          errorMessage: "Mandrill response did not contain a message id",
        };
      }

      return {
        success: true,
        providerMessageId: rawId,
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
          errorMessage: "Request to Mandrill timed out after 10 seconds",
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
    return parseMandrillEvents(rawBody);
  }

  async verifyWebhook(
    rawBody: string,
    headers: Headers,
    secret: string,
    options: { url?: string } = {},
  ): Promise<boolean> {
    return verifyMandrillSignature(rawBody, headers, secret, registeredUrlCandidates(options.url));
  }
}
