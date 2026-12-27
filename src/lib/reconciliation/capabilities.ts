/**
 * Per-provider reconciliation capability matrix.
 *
 * Declares, from each provider's documented API (retrieved 2026-10-27),
 * which recovery mechanisms ESIray may act on automatically:
 * - idempotentReissue: the provider deduplicates a retried identical send
 *   via a caller-supplied key, so a re-issue can never duplicate delivery.
 * - statusProbe: the provider documents a single-message status lookup,
 *   so a stored providerMessageId can be resolved without touching the
 *   recipient.
 * - idempotencyKeyTtlHours: how long the provider keeps idempotency keys
 *   (null = idempotent re-issue not supported).
 *
 * Everything not declared here must go through an operator decision: the
 * provider's own dashboard remains the source of truth for unconfirmed
 * sends, and ESIray never auto-resends without a provably idempotent
 * mechanism.
 */

export interface ReconciliationCapabilities {
  readonly idempotentReissue: boolean;
  readonly idempotencyKeyTtlHours: number | null;
  readonly statusProbe: boolean;
}

const NOT_CAPABLE: ReconciliationCapabilities = {
  idempotentReissue: false,
  idempotencyKeyTtlHours: null,
  statusProbe: false,
};

/**
 * Resend (resend.com/docs/dashboard/emails/idempotency-keys,
 * resend.com/docs/api-reference/emails/retrieve-email):
 * - `Idempotency-Key` header on POST /emails; keys kept ~24h; the same key
 *   with the same payload replays the original response without re-sending.
 * - GET /emails/:id returns `last_event` for a stored email id.
 * Every other connected provider has no documented idempotent transactional
 * send endpoint, so re-issue is the operator's call.
 */
const CAPABILITIES: Record<string, ReconciliationCapabilities> = {
  resend: {
    idempotentReissue: true,
    idempotencyKeyTtlHours: 24,
    statusProbe: true,
  },
  brevo: NOT_CAPABLE,
  smtp2go: NOT_CAPABLE,
  "amazon-ses": NOT_CAPABLE,
  postmark: NOT_CAPABLE,
  mailgun: NOT_CAPABLE,
  sendgrid: NOT_CAPABLE,
  mailjet: NOT_CAPABLE,
  sparkpost: NOT_CAPABLE,
  mandrill: NOT_CAPABLE,
};

export function getReconciliationCapabilities(providerSlug: string): ReconciliationCapabilities {
  return CAPABILITIES[providerSlug] ?? NOT_CAPABLE;
}
