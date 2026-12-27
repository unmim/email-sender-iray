/**
 * Common types and interfaces for email provider adapters.
 *
 * Each provider adapter implements the ProviderAdapter interface and knows
 * how to communicate with its respective provider's API using only native
 * fetch() (no SDKs, zero pnpm dependencies).
 */

import type { ProviderDomainRecords } from "@/lib/domain-verification/types";

/**
 * Parameters for sending an email through a provider.
 */
export interface SendParams {
  from: string;
  to: string[];
  subject: string;
  htmlBody?: string;
  textBody?: string;
  replyTo?: string;
  tags?: Record<string, string>;
  /**
   * Provider-agnostic dedupe key derived from the stored message id.
   * Only providers with documented idempotent send semantics use it
   * (Resend: Idempotency-Key header); all others ignore it. Never the
   * customer-supplied idempotency_key raw — two organizations can share a
   * provider account, and customer keys could collide cross-org.
   */
  idempotencyKey?: string;
}

/**
 * Result from attempting to send an email via a provider.
 */
export interface SendResult {
  /** Whether the provider accepted the message */
  success: boolean;
  /** The provider's unique message ID (e.g., Resend's "abc123") */
  providerMessageId?: string;
  /** A provider-specific error code, if applicable */
  errorCode?: string;
  /** Human-readable error message */
  errorMessage?: string;
  /** Cost of this email in micro-USD (1/1,000,000 USD) */
  costMicros?: string;
  /** Time taken in milliseconds for the provider request */
  latencyMs?: number;
}

/**
 * Options a receiver may pass to a provider's webhook verification.
 */
export interface WebhookVerificationOptions {
  /** Injectable clock (milliseconds since the epoch) for deterministic tests. */
  now?: number;
  /** The URL the request arrived on — providers that sign the URL need it. */
  url?: string;
}

/**
 * Interface that all email provider adapters must implement.
 */
export interface ProviderAdapter {
  /** The provider catalog slug (e.g., "resend", "sendgrid") */
  readonly slug: string;
  /** The display name for UI */
  readonly displayName: string;
  /**
   * Sends an email via this provider.
   *
   * @param params - The email parameters (from, to, subject, etc.)
   * @param credentials - Decrypted credentials for this provider
   * @returns The send result
   */
  send(params: SendParams, credentials: Record<string, string>): Promise<SendResult>;
  /**
   * Normalizes a webhook payload from this provider to the standard event type.
   * Used by the webhook receiver.
   *
   * @param rawPayload - The raw webhook payload (already parsed from JSON)
   * @returns Normalized event or null if the event type is unrecognized
   */
  normalizeWebhookEvent?(rawPayload: Record<string, unknown>): NormalizedWebhookEvent | null;
  /**
   * Normalizes a complete webhook request body into zero or more events.
   *
   * Providers that batch events, post a non-JSON body, or wrap the event in
   * an envelope implement this instead of `normalizeWebhookEvent`.
   *
   * @param rawBody - The raw request body (before any parsing)
   * @param headers - The request headers
   * @returns The normalized events the body contains (possibly empty)
   */
  normalizeWebhookEvents?(rawBody: string, headers: Headers): NormalizedWebhookEvent[];
  /**
   * Reports the provider's failure events that ESIray does not model but that
   * the provider sent in this request.
   *
   * Some providers report a failure that ESIray cannot act on: Resend's
   * `email.failed` says a send failed, but ESIray has no terminal-failure
   * mapping for it, so the event changes no message state. Such an event must
   * not disappear either, so an adapter that knows about it names the event
   * type here and the receiver counts it in the Worker log.
   *
   * The receiver never persists, fans out or applies these events — they are
   * reported, not modelled.
   *
   * @param rawBody - The raw request body (before any parsing)
   * @param headers - The request headers
   * @returns The provider event type names ESIray does not act on
   */
  detectUnmodeledFailures?(rawBody: string, headers: Headers): string[];
  /**
   * Verifies an inbound webhook request signature for this provider.
   * Used by the dynamic webhook receiver (/api/webhooks/:slug/:connectionId).
   *
   * @param rawBody - The raw request body (before any parsing)
   * @param headers - The full request headers
   * @param secret - The decrypted per-connection webhook secret
   * @param options - Optional verification overrides (e.g., injectable now for tests)
   * @returns Whether the request is authentic
   */
  verifyWebhook?(
    rawBody: string,
    headers: Headers,
    secret: string,
    options?: WebhookVerificationOptions,
  ): Promise<boolean>;
  /**
   * Returns the DNS records a provider expects for a sending domain.
   *
   * Providers that expose their records through an API implement this. The
   * providers that do not return `supported: false`, so the operator can
   * paste the records the provider dashboard shows and ESIray verifies them
   * the same way.
   *
   * @param domain - The sending domain (e.g. "example.com")
   * @param credentials - The decrypted credentials of the provider connection
   * @returns The expected DNS records, or `supported: false`
   */
  getDomainVerificationRecords?(
    domain: string,
    credentials: Record<string, string>,
  ): Promise<ProviderDomainRecords>;
}

/**
 * Normalized webhook event structure (provider-agnostic).
 */
export interface NormalizedWebhookEvent {
  /** The provider's message ID for this email */
  providerMessageId: string;
  /**
   * Alternative IDs the same send may be recorded under (for example a
   * SparkPost transmission id next to its per-message id). The receiver
   * matches a send attempt against any of them.
   */
  providerMessageIds?: string[];
  /** The event type (delivered, bounced, complained, opened, etc.) */
  eventType: "delivered" | "bounced" | "complained" | "opened" | "clicked" | "unsubscribed";
  /** When the event occurred */
  occurredAt: string;
  /** The recipient email address (if available in the payload) */
  recipient?: string;
  /**
   * The provider's own id for **this event**, when the provider documents one
   * (SendGrid's `sg_event_id`, Postmark's bounce record id, the Amazon SNS
   * notification id).
   *
   * It is used as the identity of the event so a replayed delivery is
   * recognised as the same event. A provider *message* id is never used
   * here: one message produces many events, so it is not unique per event.
   */
  providerEventId?: string;
  /** Raw payload for debugging */
  rawPayload: Record<string, unknown>;
}

/**
 * Information about a provider and its adapter, returned by routing.
 */
export interface EmailProviderWithHealth {
  id: string;
  providerSlug: string;
  displayName: string;
  encryptedCredentials: string;
  isEnabled: boolean;
  priority: number;
  /** Explicit per-connection price override in micro-USD; null = use the catalog list price. */
  costOverrideMicros: string | null;
  /** Catalog list price in micro-USD for the provider this connection uses. */
  catalogCostPerEmailMicros: string | null;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  health: {
    status: string;
    consecutiveFailures: number;
    lastFailureAt: string | null;
    lastSuccessAt: string | null;
    circuitOpenUntil: string | null;
  } | null;
}
