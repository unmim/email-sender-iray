/**
 * Brevo email provider adapter.
 *
 * Brevo (formerly Sendinblue) offers a transactional email REST API with a
 * free tier of 300 emails/day.
 *
 * API Docs: https://developers.brevo.com/reference/sendemail
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import { verifyBearerToken } from "@/lib/webhooks/bearer";

const SEND_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const SEND_TIMEOUT_MS = 10000;
const COST_MICROS = "250";

/**
 * Splits a "Name <email@example.com>" or "email@example.com" address into
 * the sender object shape Brevo expects ({ name, email }).
 */
function splitSenderAddress(address: string): { name?: string; email: string } {
  const trimmed = address.trim();
  const open = trimmed.lastIndexOf("<");
  const close = trimmed.lastIndexOf(">");

  if (open !== -1 && close > open) {
    const name = trimmed
      .slice(0, open)
      .trim()
      .replace(/^["']|["']$/g, "");
    const email = trimmed.slice(open + 1, close).trim();
    return name ? { name, email } : { email };
  }

  return { email: trimmed };
}

/**
 * Parses a webhook date into ISO format, falling back to the current time
 * when the value is missing or unparseable.
 */
function toIsoOrNow(value: unknown): string {
  const parsed = new Date(String(value)).getTime();
  return Number.isNaN(parsed) ? new Date().toISOString() : new Date(parsed).toISOString();
}

export class BrevoAdapter implements ProviderAdapter {
  readonly slug = "brevo";
  readonly displayName = "Brevo";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    if (!apiKey) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "Brevo API key not configured",
      };
    }

    const body: Record<string, unknown> = {
      sender: splitSenderAddress(params.from),
      to: params.to.map((email) => ({ email })),
      subject: params.subject,
    };

    if (params.htmlBody) body.htmlContent = params.htmlBody;
    if (params.textBody) body.textContent = params.textBody;
    if (params.replyTo) body.replyTo = { email: params.replyTo };

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

      const response = await fetch(SEND_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as Record<
          string,
          unknown
        > | null;

        const rawCode = typeof errorBody?.code === "string" ? errorBody.code : "";
        const rawMessage = typeof errorBody?.message === "string" ? errorBody.message : "";

        const statusLabel = `HTTP ${response.status}`;
        const detail = rawMessage || response.statusText;
        const errorMessage = detail ? `${statusLabel}: ${detail}` : statusLabel;
        const errorCode = rawCode || `HTTP_${response.status}`;

        return {
          success: false,
          latencyMs,
          costMicros: COST_MICROS,
          errorCode,
          errorMessage,
        };
      }

      const data = (await response.json().catch(() => ({}))) as {
        messageId?: string;
      };

      return {
        success: true,
        providerMessageId: data.messageId,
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
          errorMessage: "Request to Brevo timed out after 10 seconds",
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
    const eventType = String(rawPayload.event || "").toLowerCase();

    // Brevo transactional webhook events (official list, verified 2026-11-23):
    // request, delivered, opened, unique_opened, proxy_open, unique_proxy_open,
    // click, soft_bounce, hard_bounce, invalid_email, spam, blocked, deferred,
    // error, unsubscribed.
    //
    // A soft bounce is a temporary deferral, not a permanent failure: it must
    // never suppress the address (the recipient is still reachable), so it is
    // ignored exactly like Mailgun's temporary failure. "blocked", "deferred",
    // "error" and "request" carry no delivery outcome either.
    let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;

    switch (eventType) {
      case "delivered":
        normalizedType = "delivered";
        break;
      case "opened":
      case "unique_opened":
      case "proxy_open":
      case "unique_proxy_open":
        normalizedType = "opened";
        break;
      case "click":
        normalizedType = "clicked";
        break;
      case "hard_bounce":
      case "invalid_email":
        normalizedType = "bounced";
        break;
      case "spam":
        normalizedType = "complained";
        break;
      case "unsubscribed":
        normalizedType = "unsubscribed";
        break;
      default:
        return null;
    }

    return {
      providerMessageId: String(rawPayload["message-id"] || ""),
      eventType: normalizedType,
      occurredAt: toIsoOrNow(rawPayload.date),
      recipient: String(rawPayload.email || ""),
      rawPayload,
    };
  }

  async verifyWebhook(_rawBody: string, headers: Headers, secret: string): Promise<boolean> {
    return verifyBearerToken(headers, secret);
  }
}
