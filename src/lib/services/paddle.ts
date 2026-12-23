/**
 * Internal Paddle services — database access WITHOUT auth checks.
 *
 * These are used by the Paddle webhook route (src/app/api/webhooks/paddle),
 * which authenticates via Paddle's signature verification — not user
 * sessions.
 *
 * Idempotency: `paddle_events.paddle_event_id` has a UNIQUE constraint.
 * Inserting with `onConflictDoNothing` makes webhook retries safe —
 * Paddle re-delivers events until it receives a 2xx response.
 *
 * Ordering: Paddle does not guarantee webhook delivery order, so the
 * subscription row carries an ordering watermark (`paddle_event_epoch_ms` +
 * `paddle_event_id`). A state change is applied with a **conditional**
 * update whose predicate is the ordering rule, which makes the write the
 * atomic claim: two workers that race on the same event cannot both apply
 * it, and an older event can never overwrite a newer state. D1 has no
 * transactions, so the predicate in the UPDATE is what guarantees the
 * invariant.
 */

import { getDb } from "@/lib/db/db";
import { paddleEvents, subscriptions } from "@/lib/db/schema";
import type {
  PaddleEvent as PaddleEventRow,
  Subscription,
  SubscriptionStatus,
} from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { isNewerPaddleEvent, paddleEventOrderFromRow } from "@/lib/paddle/event-order";

export interface InternalRecordPaddleEventInput {
  paddleEventId: string;
  eventType: string;
  occurredAt: string;
  rawPayload: string;
}

export async function recordPaddleEventInternal(input: InternalRecordPaddleEventInput): Promise<{
  event: PaddleEventRow;
  duplicate: boolean;
}> {
  const db = getDb();

  const [inserted] = await db
    .insert(paddleEvents)
    .values({
      paddleEventId: input.paddleEventId,
      eventType: input.eventType,
      occurredAt: input.occurredAt,
      rawPayload: input.rawPayload,
      status: "received",
    })
    .onConflictDoNothing({ target: paddleEvents.paddleEventId })
    .returning();

  if (inserted) {
    return { event: inserted, duplicate: false };
  }

  const [existing] = await db
    .select()
    .from(paddleEvents)
    .where(eq(paddleEvents.paddleEventId, input.paddleEventId))
    .limit(1);

  if (!existing) {
    throw new Error(`Failed to record Paddle event ${input.paddleEventId}`);
  }

  return { event: existing, duplicate: true };
}

export async function markPaddleEventInternal(
  eventId: string,
  update: {
    status: "processed" | "failed";
    action?: string | null;
    processingError?: string | null;
  },
): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();

  await db
    .update(paddleEvents)
    .set({
      status: update.status,
      action: update.action ?? null,
      processingError: update.status === "failed" ? (update.processingError ?? null) : null,
      processedAt: update.status === "processed" ? now : null,
    })
    .where(eq(paddleEvents.id, eventId));
}

export async function setPaddleEventOrganization(
  eventId: string,
  organizationId: string,
): Promise<void> {
  const db = getDb();
  await db.update(paddleEvents).set({ organizationId }).where(eq(paddleEvents.id, eventId));
}

/** The full subscription state an event carries. */
export interface InternalSubscriptionEventInput {
  organizationId: string;
  paddleSubscriptionId: string;
  paddleCustomerId: string;
  planId: string;
  includedVolume: number;
  status: SubscriptionStatus;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  paddleEventId: string;
  paddleEventOccurredAt: string;
  paddleEventEpochMs: number;
}

/** A status-only change (the plan cannot be resolved from the payload). */
export interface InternalSubscriptionStatusInput {
  paddleSubscriptionId: string;
  status: SubscriptionStatus;
  paddleEventId: string;
  paddleEventOccurredAt: string;
  paddleEventEpochMs: number;
}

/** Why a subscription state change was (not) applied. */
export type SubscriptionApplyReason = "applied" | "stale" | "terminal" | "missing";

export interface InternalSubscriptionApplyResult {
  subscription: Subscription | null;
  applied: boolean;
  reason: SubscriptionApplyReason;
}

function subscriptionWatermark(input: {
  paddleEventId: string;
  paddleEventOccurredAt: string;
  paddleEventEpochMs: number;
}): {
  paddleEventId: string;
  paddleEventOccurredAt: string;
  paddleEventEpochMs: number;
} {
  return {
    paddleEventId: input.paddleEventId,
    paddleEventOccurredAt: input.paddleEventOccurredAt,
    paddleEventEpochMs: input.paddleEventEpochMs,
  };
}

/**
 * The ordering predicate of the conditional update.
 *
 * The row may only be changed by an event that is strictly newer than the
 * watermark it already carries: a later millisecond, or the same millisecond
 * with a greater event id.
 */
function newerThanWatermark(epochMs: number, eventId: string) {
  return sql`(
    ${subscriptions.paddleEventEpochMs} IS NULL
    OR ${subscriptions.paddleEventEpochMs} < ${epochMs}
    OR (
      ${subscriptions.paddleEventEpochMs} = ${epochMs}
      AND COALESCE(${subscriptions.paddleEventId}, '') < ${eventId}
    )
  )`;
}

/**
 * Finds the subscription row an event belongs to — by organization first (a
 * customer that re-subscribes keeps one row per organization), then by the
 * Paddle subscription id.
 */
async function findSubscriptionRow(
  organizationId: string,
  paddleSubscriptionId: string,
): Promise<Subscription | null> {
  const db = getDb();

  const [byOrg] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, organizationId))
    .limit(1);
  if (byOrg) return byOrg;

  const [byPaddleId] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.paddleSubscriptionId, paddleSubscriptionId))
    .limit(1);
  return byPaddleId ?? null;
}

async function readSubscriptionRow(id: string): Promise<Subscription | null> {
  const db = getDb();
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1);
  return row ?? null;
}

/**
 * Applies an event to an existing subscription row.
 *
 * The update is conditional on the ordering watermark, so the write itself
 * is the atomic claim: a worker that lost the race updates nothing.
 */
async function applySubscriptionState(
  existing: Subscription,
  input: InternalSubscriptionEventInput,
): Promise<InternalSubscriptionApplyResult> {
  const db = getDb();
  const incoming = { epochMs: input.paddleEventEpochMs, eventId: input.paddleEventId };

  if (!isNewerPaddleEvent(paddleEventOrderFromRow(existing), incoming)) {
    return { subscription: existing, applied: false, reason: "stale" };
  }

  if (
    existing.status === "canceled" &&
    existing.paddleSubscriptionId === input.paddleSubscriptionId &&
    input.status !== "canceled"
  ) {
    return { subscription: existing, applied: false, reason: "terminal" };
  }

  const [updated] = await db
    .update(subscriptions)
    .set({
      paddleSubscriptionId: input.paddleSubscriptionId,
      paddleCustomerId: input.paddleCustomerId,
      planId: input.planId,
      includedVolume: input.includedVolume,
      status: input.status,
      currentPeriodStart: input.currentPeriodStart ?? null,
      currentPeriodEnd: input.currentPeriodEnd ?? null,
      updatedAt: new Date().toISOString(),
      ...subscriptionWatermark(input),
    })
    .where(
      and(
        eq(subscriptions.id, existing.id),
        newerThanWatermark(input.paddleEventEpochMs, input.paddleEventId),
      ),
    )
    .returning();

  if (updated) {
    return { subscription: updated, applied: true, reason: "applied" };
  }

  return {
    subscription: await readSubscriptionRow(existing.id),
    applied: false,
    reason: "stale",
  };
}

/**
 * Applies a Paddle subscription event to the local subscription row.
 *
 * The event is only applied when it is strictly newer than the watermark the
 * row carries; an older or repeated delivery leaves the state untouched. A
 * canceled subscription is terminal for that Paddle subscription: a later
 * event cannot revive it (a new subscription is a new subscription id and is
 * applied normally).
 */
export async function applySubscriptionEventInternal(
  input: InternalSubscriptionEventInput,
): Promise<InternalSubscriptionApplyResult> {
  const db = getDb();
  const existing = await findSubscriptionRow(input.organizationId, input.paddleSubscriptionId);

  if (existing) {
    return applySubscriptionState(existing, input);
  }

  const [inserted] = await db
    .insert(subscriptions)
    .values({
      organizationId: input.organizationId,
      paddleSubscriptionId: input.paddleSubscriptionId,
      paddleCustomerId: input.paddleCustomerId,
      planId: input.planId,
      includedVolume: input.includedVolume,
      status: input.status,
      currentPeriodStart: input.currentPeriodStart ?? null,
      currentPeriodEnd: input.currentPeriodEnd ?? null,
      updatedAt: new Date().toISOString(),
      ...subscriptionWatermark(input),
    })
    .onConflictDoNothing()
    .returning();

  if (inserted) {
    return { subscription: inserted, applied: true, reason: "applied" };
  }

  const raced = await findSubscriptionRow(input.organizationId, input.paddleSubscriptionId);
  if (!raced) {
    return { subscription: null, applied: false, reason: "missing" };
  }
  return applySubscriptionState(raced, input);
}

/**
 * Applies a status-only Paddle change (a payment failure, or a lifecycle
 * event whose plan cannot be resolved) under the same ordering rule.
 */
export async function applySubscriptionStatusInternal(
  input: InternalSubscriptionStatusInput,
): Promise<InternalSubscriptionApplyResult> {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.paddleSubscriptionId, input.paddleSubscriptionId))
    .limit(1);

  if (!existing) {
    return { subscription: null, applied: false, reason: "missing" };
  }

  const incoming = { epochMs: input.paddleEventEpochMs, eventId: input.paddleEventId };
  if (!isNewerPaddleEvent(paddleEventOrderFromRow(existing), incoming)) {
    return { subscription: existing, applied: false, reason: "stale" };
  }

  if (existing.status === "canceled" && input.status !== "canceled") {
    return { subscription: existing, applied: false, reason: "terminal" };
  }

  const [updated] = await db
    .update(subscriptions)
    .set({
      status: input.status,
      updatedAt: new Date().toISOString(),
      ...subscriptionWatermark(input),
    })
    .where(
      and(
        eq(subscriptions.id, existing.id),
        newerThanWatermark(input.paddleEventEpochMs, input.paddleEventId),
      ),
    )
    .returning();

  if (updated) {
    return { subscription: updated, applied: true, reason: "applied" };
  }

  return {
    subscription: await readSubscriptionRow(existing.id),
    applied: false,
    reason: "stale",
  };
}

export async function findSubscriptionByPaddleIdInternal(
  paddleSubscriptionId: string,
): Promise<Subscription | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.paddleSubscriptionId, paddleSubscriptionId))
    .limit(1);
  return row ?? null;
}

export async function findSubscriptionByCustomerIdInternal(
  paddleCustomerId: string,
): Promise<Subscription | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.paddleCustomerId, paddleCustomerId))
    .limit(1);
  return row ?? null;
}
