/**
 * The identity of an inbound provider event.
 *
 * A provider webhook is delivered **at least once**: the provider retries a
 * delivery until it receives a 2xx, and a retry carries the same payload.
 * Every delivery of the same event must therefore be recognised as the same
 * event, otherwise a replay re-applies the state transitions, re-counts the
 * usage and fans the event out again.
 *
 * The identity has two parts:
 *
 *  - **The attempt** — the send attempt the event belongs to, or the email
 *    message when the event could not be tied to an attempt. It scopes the
 *    identity to one tenant and one send: two organizations never share an
 *    attempt.
 *  - **The event itself** — the provider's own event id when the provider
 *    supplies a stable per-event id, otherwise the event type, the recipient
 *    and the timestamp.
 *
 * The recipient is part of the identity because several providers deliver
 * **one record per recipient** with the same timestamp: SendGrid, Postmark,
 * Mailjet, SparkPost, Mandrill and SMTP2GO all post a batch where two
 * recipients of the same message share the type and the second. The old
 * `(send_attempt_id, event_type, occurred_at)` key collapsed those records
 * into one.
 *
 * A provider *message* id is never used as the event identity: one message
 * produces many events (delivered, opened, clicked, bounced), so it is not
 * unique per event.
 */

/** The identity parts of an inbound provider event. */
export interface ProviderEventIdentityInput {
  /** The send attempt id, or the email message id when there is no attempt. */
  attemptKey: string;
  /** The normalized ESIray event type. */
  eventType: string;
  /** The recipient the event is about (may be empty). */
  recipient?: string;
  /** The provider's own per-event id (may be empty). */
  providerEventId?: string;
  /** When the event happened. */
  occurredAt: string;
}

/** The prefix that separates this identity format from any older one. */
const IDENTITY_VERSION = "v1";

/**
 * Normalises a recipient address for the identity: trimmed and lower-cased,
 * so `Alice@Example.com` and `alice@example.com` are the same recipient.
 */
export function normalizeRecipient(recipient: string | null | undefined): string {
  if (typeof recipient !== "string") return "";
  return recipient.trim().toLowerCase();
}

/**
 * Builds the dedupe key of a provider event.
 *
 * The key is a plain string — it is stored in a UNIQUE column and compared
 * by SQLite, so it must be deterministic and must never contain the
 * separator in a way that makes two different identities collide. The
 * attempt key and the event id are opaque values, so every part is length
 * prefixed.
 */
export function buildProviderEventDedupeKey(input: ProviderEventIdentityInput): string {
  const recipient = normalizeRecipient(input.recipient);
  const providerEventId = (input.providerEventId ?? "").trim();
  const eventIdentity = providerEventId ? `id:${providerEventId}` : `at:${input.occurredAt.trim()}`;

  return [
    IDENTITY_VERSION,
    `attempt:${input.attemptKey}`,
    `type:${input.eventType}`,
    `recipient:${recipient}`,
    eventIdentity,
  ].join("|");
}
