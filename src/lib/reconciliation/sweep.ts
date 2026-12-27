/**
 * Stale send-state detection for the jobs Worker cron (J8.3).
 *
 * Surfaces — never mutates: a message stuck in "sending" or left in
 * "pending_reconciliation" is surfaced only as evidence for operators.
 * ESIray never re-claims or auto-resends except through the provably
 * idempotent reconciliation path (resolve.ts), and every reconciliation
 * resolution writes an audit record.
 */

import type { D1Db } from "../db/d1-client";
import { emailMessages } from "../db/schema";
import { and, eq, lt } from "drizzle-orm";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** A `pending_reconciliation` message older than this is surfaced as stale. */
export const STALE_PENDING_RECONCILIATION_DAYS = 7;

/**
 * A message still in "sending" this long after its claim could only be
 * claim-crash evidence: a live send always finishes within the 25s
 * SEND_DEADLINE_MS (engine), which is far shorter than this cutoff.
 */
export const STUCK_SENDING_CUTOFF_MS = 60 * 60 * 1000;

export interface StaleMessageRef {
  id: string;
  organizationId: string;
  ageMs: number;
}

export interface StaleSweepSummary {
  stalePendingReconciliation: StaleMessageRef[];
  stuckSending: StaleMessageRef[];
}

export async function sweepStaleMessages(
  db: D1Db,
  now: number = Date.now(),
): Promise<StaleSweepSummary> {
  const pendingCutoff = new Date(
    now - STALE_PENDING_RECONCILIATION_DAYS * MILLISECONDS_PER_DAY,
  ).toISOString();
  const sendingCutoff = new Date(now - STUCK_SENDING_CUTOFF_MS).toISOString();

  const stalePendingRows = await db
    .select({
      id: emailMessages.id,
      organizationId: emailMessages.organizationId,
      createdAt: emailMessages.createdAt,
    })
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.status, "pending_reconciliation"),
        lt(emailMessages.createdAt, pendingCutoff),
      ),
    );

  const sendingRows = await db
    .select({
      id: emailMessages.id,
      organizationId: emailMessages.organizationId,
      createdAt: emailMessages.createdAt,
      scheduledAt: emailMessages.scheduledAt,
    })
    .from(emailMessages)
    .where(and(eq(emailMessages.status, "sending"), lt(emailMessages.createdAt, sendingCutoff)));

  const stalePendingReconciliation = stalePendingRows.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    ageMs: now - new Date(row.createdAt).getTime(),
  }));

  const stuckSending = sendingRows
    .map((row) => {
      const startedAtMs = row.scheduledAt
        ? Math.max(new Date(row.createdAt).getTime(), new Date(row.scheduledAt).getTime())
        : new Date(row.createdAt).getTime();
      return { row, startedAtMs };
    })
    .filter(({ startedAtMs }) => now - startedAtMs > STUCK_SENDING_CUTOFF_MS)
    .map(({ row, startedAtMs }) => ({
      id: row.id,
      organizationId: row.organizationId,
      ageMs: now - startedAtMs,
    }));

  return { stalePendingReconciliation, stuckSending };
}
