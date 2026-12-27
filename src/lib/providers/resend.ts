/**
 * Resend email provider adapter.
 *
 * Resend is an email API built for developers. It offers a simple REST API
 * with good free tier limits (100 emails/day, 3,000/month).
 *
 * API Docs: https://resend.com/docs/send-api
 */

import type { ProviderAdapter, SendParams, SendResult, NormalizedWebhookEvent } from "./types";
import type { ProviderDomainRecords } from "@/lib/domain-verification/types";
import { fetchResendDomainRecords } from "@/lib/domain-verification/provider-records/resend";
import { verifyStandardWebhooks } from "@/lib/webhooks/standard-webhooks";

/**
 * The Resend event type that reports a failed send.
 *
 * Resend documents `email.failed` as "the email failed to send due to an
 * error" (invalid recipients, API key problems, domain verification issues,
 * email quota limits, other sending failures). The event carries the email id
 * but no RFC message id, and ESIray has no terminal-failure mapping for it,
 * so the receiver reports it and changes no message state.
 *
 * Docs: https://resend.com/docs/webhooks/emails/failed
 */
const RESEND_FAILED_EVENT_TYPE = "email.failed";

export class ResendAdapter implements ProviderAdapter {
  readonly slug = "resend";
  readonly displayName = "Resend";

  async send(params: SendParams, credentials: Record<string, string>): Promise<SendResult> {
    const apiKey = credentials.api_key;
    if (!apiKey) {
      return {
        success: false,
        errorCode: "CREDENTIALS_MISSING",
        errorMessage: "Resend API key not configured",
      };
    }

    // Build the request body
    const body: Record<string, unknown> = {
      from: params.from,
      to: params.to,
      subject: params.subject,
    };

    if (params.htmlBody) body.html = params.htmlBody;
    if (params.textBody) body.text = params.textBody;
    if (params.replyTo) body.reply_to = params.replyTo;

    // Resend blocks requests without a User-Agent header (403 error code 1010)
    const USER_AGENT = "ESIray/1.0";

    // Resend doesn't have tags — we could use their "tags" feature but for MVP skip

    // Resend keeps idempotency keys for 24h; replaying the same key with the
    // same payload returns the original email id without re-sending. Keys are
    // 1-256 chars (our internal message ids are 36-char UUIDs).
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    };
    if (params.idempotencyKey) {
      headers["Idempotency-Key"] = params.idempotencyKey;
    }

    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        signal: controller.signal,
        headers,
        body: JSON.stringify(body),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as Record<
          string,
          unknown
        > | null;

        const rawName = typeof errorBody?.name === "string" ? errorBody.name : "";
        const rawMessage = typeof errorBody?.message === "string" ? errorBody.message : "";

        const statusLabel = `HTTP ${response.status}`;
        const detail = rawMessage || response.statusText;
        const errorMessage = detail ? `${statusLabel}: ${detail}` : statusLabel;
        const errorCode = rawName || rawMessage || `HTTP_${response.status}`;

        return {
          success: false,
          latencyMs,
          costMicros: "400",
          errorCode,
          errorMessage,
        };
      }

      const data = await response.json().catch(() => ({}));

      return {
        success: true,
        providerMessageId: data.id,
        latencyMs,
        costMicros: "400", // Resend costs ~0.0004 USD per email = 400 micros
      };
    } catch (error) {
      const latencyMs = Date.now() - startTime;

      // Handle timeout
      if (error instanceof Error && error.name === "AbortError") {
        return {
          success: false,
          latencyMs,
          costMicros: "400",
          errorCode: "TIMEOUT",
          errorMessage: "Request to Resend timed out after 10 seconds",
        };
      }

      return {
        success: false,
        latencyMs,
        costMicros: "400",
        errorCode: "REQUEST_FAILED",
        errorMessage: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  normalizeWebhookEvent(rawPayload: Record<string, unknown>): NormalizedWebhookEvent | null {
    const eventType = String(rawPayload.type || "").toLowerCase();

    // Resend webhook types: email.delivered, email.bounced, email.complained,
    // email.opened, email.clicked
    let normalizedType: NormalizedWebhookEvent["eventType"] | null = null;

    switch (eventType) {
      case "email.delivered":
        normalizedType = "delivered";
        break;
      case "email.bounced":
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
      default:
        return null; // Unknown event type, skip
    }

    const data = (rawPayload.data ?? {}) as Record<string, unknown>;

    // Resend payloads carry impacted recipients in data.to (array);
    // data.recipient is not part of the documented webhook schema
    const toList = Array.isArray(data.to) ? (data.to as string[]) : [];

    return {
      providerMessageId: String(data.email_id || data.message_id || ""),
      eventType: normalizedType,
      occurredAt: new Date(
        (data.created_at as string) || (rawPayload.created_at as string) || Date.now(),
      ).toISOString(),
      recipient: String(data.recipient || toList[0] || ""),
      rawPayload,
    };
  }

  /**
   * Reports the failure events Resend sends that ESIray does not model.
   *
   * Only `email.failed` is reported. The other Resend event types ESIray does
   * not model (`email.sent`, `email.scheduled`, `email.suppressed`,
   * `email.delivery_delayed`) are routine progress reports — `email.sent`
   * alone arrives once per email — so reporting them would bury the signal.
   */
  detectUnmodeledFailures(rawBody: string, _headers: Headers): string[] {
    try {
      const payload = JSON.parse(rawBody) as Record<string, unknown>;
      const type = String(payload.type || "").toLowerCase();
      return type === RESEND_FAILED_EVENT_TYPE ? [type] : [];
    } catch {
      return [];
    }
  }

  verifyWebhook(
    rawBody: string,
    headers: Headers,
    secret: string,
    options: { now?: number } = {},
  ): Promise<boolean> {
    return verifyStandardWebhooks(
      rawBody,
      {
        id: headers.get("svix-id"),
        timestamp: headers.get("svix-timestamp"),
        signature: headers.get("svix-signature"),
      },
      secret,
      options,
    );
  }

  getDomainVerificationRecords(
    domain: string,
    credentials: Record<string, string>,
  ): Promise<ProviderDomainRecords> {
    return fetchResendDomainRecords(domain, credentials);
  }
}
