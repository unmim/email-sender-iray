/**
 * Persistence for AI-assisted automation occurrences.
 *
 * Every row is one occurrence of one recurring schedule. The unique index on
 * (schedule_id, occurrence_at) is the idempotency boundary: a repeated cron
 * tick, a retried worker, or a double approval can never produce a second
 * occurrence.
 */

import { and, desc, eq } from "drizzle-orm";
import type { D1Db } from "../db/d1-client";
import {
  emailScheduleExecutions,
  type EmailScheduleExecution,
  type AutomationExecutionStatus,
} from "../db/schema";

export const AUTOMATION_EXECUTION_STATUS_VALUES: readonly AutomationExecutionStatus[] = [
  "generating",
  "pending_approval",
  "approved",
  "sent",
  "rejected",
  "failed",
  "skipped",
  "pending_reconciliation",
];

export interface CreateExecutionInput {
  organizationId: string;
  scheduleId: string;
  occurrenceAt: string;
  status: AutomationExecutionStatus;
  contextFields: string[];
  error?: string | null;
}

export async function insertExecution(
  db: D1Db,
  input: CreateExecutionInput,
): Promise<EmailScheduleExecution | null> {
  const now = new Date().toISOString();
  const [row] = await db
    .insert(emailScheduleExecutions)
    .values({
      organizationId: input.organizationId,
      scheduleId: input.scheduleId,
      occurrenceAt: input.occurrenceAt,
      status: input.status,
      contextFields: JSON.stringify(input.contextFields),
      error: input.error ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({
      target: [emailScheduleExecutions.scheduleId, emailScheduleExecutions.occurrenceAt],
    })
    .returning();
  return row ?? null;
}

export async function getExecutionById(
  db: D1Db,
  organizationId: string,
  executionId: string,
): Promise<EmailScheduleExecution | null> {
  const [row] = await db
    .select()
    .from(emailScheduleExecutions)
    .where(
      and(
        eq(emailScheduleExecutions.id, executionId),
        eq(emailScheduleExecutions.organizationId, organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findPendingExecution(
  db: D1Db,
  scheduleId: string,
): Promise<EmailScheduleExecution | null> {
  const [row] = await db
    .select()
    .from(emailScheduleExecutions)
    .where(
      and(
        eq(emailScheduleExecutions.scheduleId, scheduleId),
        eq(emailScheduleExecutions.status, "pending_approval"),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listExecutions(
  db: D1Db,
  options: {
    organizationId: string;
    scheduleId?: string | null;
    status?: string | null;
    limit: number;
    offset: number;
  },
): Promise<EmailScheduleExecution[]> {
  const statusFilter = options.status
    ? (AUTOMATION_EXECUTION_STATUS_VALUES as readonly string[]).includes(options.status)
      ? options.status
      : "__none__"
    : null;
  return db
    .select()
    .from(emailScheduleExecutions)
    .where(
      and(
        eq(emailScheduleExecutions.organizationId, options.organizationId),
        options.scheduleId ? eq(emailScheduleExecutions.scheduleId, options.scheduleId) : undefined,
        statusFilter ? eq(emailScheduleExecutions.status, statusFilter) : undefined,
      ),
    )
    .orderBy(desc(emailScheduleExecutions.createdAt))
    .limit(options.limit)
    .offset(options.offset);
}

export async function updateExecutionStatus(
  db: D1Db,
  executionId: string,
  status: AutomationExecutionStatus,
  extra: {
    error?: string | null;
    subject?: string | null;
    body?: string | null;
    aiProvider?: string | null;
    aiModel?: string | null;
    messageId?: string | null;
  } = {},
): Promise<void> {
  const updates: Partial<typeof emailScheduleExecutions.$inferInsert> = {
    status,
    updatedAt: new Date().toISOString(),
  };
  if ("error" in extra) updates.error = extra.error ?? null;
  if ("subject" in extra) updates.subject = extra.subject ?? null;
  if ("body" in extra) updates.body = extra.body ?? null;
  if ("aiProvider" in extra) updates.aiProvider = extra.aiProvider ?? null;
  if ("aiModel" in extra) updates.aiModel = extra.aiModel ?? null;
  if ("messageId" in extra) updates.messageId = extra.messageId ?? null;

  await db
    .update(emailScheduleExecutions)
    .set(updates)
    .where(eq(emailScheduleExecutions.id, executionId));
}

/**
 * Atomically claims an occurrence for approval.
 *
 * The conditional update is the double-approval guard: only the first
 * approver moves the row out of `pending_approval`, so a second (or
 * concurrent) approval finds nothing to claim and never sends twice.
 */
export async function claimExecutionForApproval(
  db: D1Db,
  executionId: string,
  userId: string,
): Promise<boolean> {
  const now = new Date().toISOString();
  const [claimed] = await db
    .update(emailScheduleExecutions)
    .set({ status: "approved", approvedAt: now, approvedByUserId: userId, updatedAt: now })
    .where(
      and(
        eq(emailScheduleExecutions.id, executionId),
        eq(emailScheduleExecutions.status, "pending_approval"),
      ),
    )
    .returning({ id: emailScheduleExecutions.id });
  return Boolean(claimed);
}

export async function rejectExecution(
  db: D1Db,
  executionId: string,
  userId: string,
): Promise<boolean> {
  const now = new Date().toISOString();
  const [rejected] = await db
    .update(emailScheduleExecutions)
    .set({ status: "rejected", approvedAt: now, approvedByUserId: userId, updatedAt: now })
    .where(
      and(
        eq(emailScheduleExecutions.id, executionId),
        eq(emailScheduleExecutions.status, "pending_approval"),
      ),
    )
    .returning({ id: emailScheduleExecutions.id });
  return Boolean(rejected);
}

export async function countPendingExecutions(db: D1Db, organizationId: string): Promise<number> {
  const rows = await db
    .select({ id: emailScheduleExecutions.id })
    .from(emailScheduleExecutions)
    .where(
      and(
        eq(emailScheduleExecutions.organizationId, organizationId),
        eq(emailScheduleExecutions.status, "pending_approval"),
      ),
    );
  return rows.length;
}
