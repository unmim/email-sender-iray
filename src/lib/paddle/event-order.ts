/**
 * Ordering rules for Paddle Billing webhook events.
 *
 * Paddle does **not** guarantee webhook delivery order: a retry of an older
 * event can arrive after a newer one, and two events can share the same
 * `occurred_at`. ESIray therefore compares events by the moment they
 * happened and only lets a strictly newer event change the stored
 * subscription state.
 *
 * Comparison rules (deterministic, no delivery-order assumption):
 *  1. `occurred_at` is parsed into **epoch milliseconds** — the raw ISO
 *     strings are not compared lexicographically because Paddle sends
 *     micro/nanosecond precision and the fractional digits are not padded.
 *  2. Events with the same millisecond are ordered by `event_id` — the
 *     greater id wins. Paddle event ids are unique per event and are reused
 *     across retries, so this is a stable, total order.
 *  3. An event is only applied when it is **strictly** newer. The same event
 *     delivered twice is therefore never applied twice.
 *
 * References (verified 2026-11-24):
 * - https://developer.paddle.com/webhooks/overview — delivery is retried
 *   until the endpoint answers 2xx; the same `event_id` is reused.
 * - https://developer.paddle.com/build/subscriptions/provision-access-webhooks
 *   — `occurred_at` and the subscription status vocabulary.
 */

/** The ordering watermark stored next to a subscription. */
export interface PaddleEventOrder {
  /** The event time in epoch milliseconds. */
  epochMs: number;
  /** The Paddle event id — the deterministic tie-break. */
  eventId: string;
}

/**
 * Parses a Paddle `occurred_at` timestamp into epoch milliseconds.
 *
 * @param occurredAt - The raw timestamp from the webhook envelope.
 * @returns The epoch milliseconds, or null when the value is missing or not
 *   a timestamp ESIray can order.
 */
export function parsePaddleOccurredAt(occurredAt: string | null | undefined): number | null {
  if (typeof occurredAt !== "string") return null;
  const trimmed = occurredAt.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return parsed;
}

/**
 * Whether the incoming event is strictly newer than the stored watermark.
 *
 * @param stored - The watermark on the subscription row, or null when the row
 *   has never seen an event (nothing to overwrite).
 * @param incoming - The event that is being applied.
 */
export function isNewerPaddleEvent(
  stored: PaddleEventOrder | null,
  incoming: PaddleEventOrder,
): boolean {
  if (!stored) return true;
  if (incoming.epochMs > stored.epochMs) return true;
  if (incoming.epochMs < stored.epochMs) return false;
  return incoming.eventId > stored.eventId;
}

/**
 * The watermark of a subscription row.
 *
 * @param row - The stored watermark columns.
 */
export function paddleEventOrderFromRow(row: {
  paddleEventEpochMs: number | null;
  paddleEventId: string | null;
}): PaddleEventOrder | null {
  if (row.paddleEventEpochMs === null || !row.paddleEventId) return null;
  return { epochMs: row.paddleEventEpochMs, eventId: row.paddleEventId };
}
