import { getDb } from "@/lib/db/db";
import { emailMessages, emailSchedules, organizations } from "@/lib/db/schema";
import { processMessage } from "@/lib/send-engine";
import { eq, and, asc, lte, inArray, isNull, sql } from "drizzle-orm";
import { getNextRunInstant } from "@/lib/cron";
import { renderEmailContent, resolveEmailTemplate } from "@/lib/email-content";
import { getOrgPlanLimitsWithDb } from "./plan-limits";
import { recurringPlanFailure } from "./recurring-limits";
import { runScheduleExecutionChecks } from "./schedule-execution-checks";
import { runAiAutomationOccurrence } from "./ai/automation-runner";
import { logError, logWarn } from "./logging";

export const MAX_PENDING_CLAIM_PER_ORG_PER_RUN = 10;

/**
 * How many due rows are scanned per run before the per-organization cap is
 * applied. The scan window is wider than the batch so that one busy
 * organization cannot fill the whole batch and starve the others.
 */
export const DUE_MESSAGE_SCAN_WINDOW = 200;

/**
 * How many due messages are attempted in one cron run.
 */
export const MAX_MESSAGES_PER_RUN = 50;

/**
 * Wall-clock budget for one cron run.
 *
 * A Cloudflare Cron Trigger is terminated after 15 minutes (official limit,
 * checked 2026-11-20). A message that is claimed for sending when the
 * invocation is killed stays in "sending" forever — the stale sweep only
 * surfaces it, it never re-sends it. The run therefore stops starting new
 * work once the budget is spent; the remaining messages stay "scheduled" and
 * are picked up by the next minute's run.
 */
export const SCHEDULED_RUN_TIME_BUDGET_MS = 8 * 60 * 1000;

export type ScheduledOutcome =
  "success" | "failed" | "pending_reconciliation" | "skipped" | "awaiting_approval";

export interface ScheduledProcessingResult {
  processed: number;
  failed: number;
  pendingReconciliation: number;
  recurringProcessed: number;
  recurringFailed: number;
  recurringPendingReconciliation: number;
  aiPendingApproval: number;
}

type Db = ReturnType<typeof getDb>;
type MessageRow = typeof emailMessages.$inferSelect;
type ScheduleRow = typeof emailSchedules.$inferSelect;

interface SendOutcome {
  outcome: ScheduledOutcome;
  error?: string;
}

interface ScheduleClaim {
  exhausted: boolean;
  occurrenceAt: string;
}

/**
 * Processes due scheduled messages (both one-time and recurring).
 *
 * Delivery policy: each due message/occurrence is attempted at most once.
 * The send engine already fails over across providers within that attempt;
 * failures are recorded and surfaced in the dashboard instead of being
 * retried on the next cron tick (an ambiguous provider outcome must never be
 * retried, and a recurring failure must not hammer the provider every minute).
 */
export async function processScheduledMessages(): Promise<ScheduledProcessingResult> {
  const db = getDb();
  const now = new Date().toISOString();
  const deadline = Date.now() + SCHEDULED_RUN_TIME_BUDGET_MS;
  const result: ScheduledProcessingResult = {
    processed: 0,
    failed: 0,
    pendingReconciliation: 0,
    recurringProcessed: 0,
    recurringFailed: 0,
    recurringPendingReconciliation: 0,
    aiPendingApproval: 0,
  };

  for (const message of await selectDueMessages(db, now)) {
    if (Date.now() >= deadline) {
      logWarn("scheduled.time_budget_spent", {
        processed: result.processed + result.failed + result.pendingReconciliation,
        stage: "one_time_messages",
      });
      break;
    }
    try {
      const limits = await getOrgPlanLimitsWithDb(db, message.organizationId);
      if (limits.maxPendingScheduledEmails === 0) {
        await failPendingMessage(db, message.id);
        logError(
          "scheduled.plan_disallows_message",
          new Error("Plan does not allow scheduled emails"),
          { organizationId: message.organizationId, messageId: message.id },
        );
        result.failed++;
        continue;
      }

      const outcome = await processOneTimeScheduledMessage(db, message);
      if (outcome === "success") result.processed++;
      else if (outcome === "failed") result.failed++;
      else if (outcome === "pending_reconciliation") result.pendingReconciliation++;
    } catch (error) {
      logError("scheduled.unhandled_message_error", error, { messageId: message.id });
      result.failed++;
    }
  }

  for (const schedule of await selectDueSchedules(db, now)) {
    if (Date.now() >= deadline) {
      logWarn("scheduled.time_budget_spent", { stage: "recurring_schedules" });
      break;
    }
    try {
      const outcome = await processRecurringSchedule(db, schedule);
      if (outcome === "success") result.recurringProcessed++;
      else if (outcome === "failed") result.recurringFailed++;
      else if (outcome === "pending_reconciliation") result.recurringPendingReconciliation++;
      else if (outcome === "awaiting_approval") result.aiPendingApproval++;
    } catch (error) {
      logError("scheduled.unhandled_schedule_error", error, { scheduleId: schedule.id });
      result.recurringFailed++;
    }
  }

  return result;
}

/**
 * Selects the due one-time messages for this run.
 *
 * The rows are read oldest-first and the per-organization cap is applied
 * while scanning, so a single organization with a large backlog cannot take
 * the whole batch away from the others and the oldest scheduled email is
 * always served first.
 */
async function selectDueMessages(db: Db, now: string): Promise<MessageRow[]> {
  const rows = await db
    .select()
    .from(emailMessages)
    .where(and(eq(emailMessages.status, "scheduled"), lte(emailMessages.scheduledAt, now)))
    .orderBy(asc(emailMessages.scheduledAt), asc(emailMessages.id))
    .limit(DUE_MESSAGE_SCAN_WINDOW);

  const byOrg = new Map<string, MessageRow[]>();
  const selected: MessageRow[] = [];
  for (const row of rows) {
    if (selected.length >= MAX_MESSAGES_PER_RUN) break;
    const orgRows = byOrg.get(row.organizationId) ?? [];
    if (orgRows.length < MAX_PENDING_CLAIM_PER_ORG_PER_RUN) {
      orgRows.push(row);
      byOrg.set(row.organizationId, orgRows);
      selected.push(row);
    }
  }
  return selected;
}

async function selectDueSchedules(db: Db, now: string): Promise<ScheduleRow[]> {
  return db
    .select()
    .from(emailSchedules)
    .where(and(eq(emailSchedules.status, "active"), lte(emailSchedules.nextRunAt, now)))
    .limit(50);
}

export async function processOneTimeScheduledMessage(
  db: Db,
  message: MessageRow,
): Promise<ScheduledOutcome> {
  if (!message.scheduleId) {
    return processStandaloneScheduledMessage(db, message);
  }

  const [schedule] = await db
    .select()
    .from(emailSchedules)
    .where(eq(emailSchedules.id, message.scheduleId))
    .limit(1);

  if (!schedule || schedule.status !== "active") {
    await cancelPendingMessage(db, message.id);
    return "skipped";
  }

  if (hasReachedMaxRuns(schedule)) {
    await completeSchedule(db, schedule.id);
    await cancelPendingMessage(db, message.id);
    return "skipped";
  }

  const send = await sendScheduledMessage(db, message.id);
  if (send.outcome !== "skipped") {
    await recordScheduleOutcome(db, schedule.id, send);
  }
  return send.outcome;
}

export async function processStandaloneScheduledMessage(
  db: Db,
  message: MessageRow,
): Promise<ScheduledOutcome> {
  return (await sendScheduledMessage(db, message.id)).outcome;
}

export async function processRecurringSchedule(
  db: Db,
  schedule: ScheduleRow,
): Promise<ScheduledOutcome> {
  if (hasReachedMaxRuns(schedule)) {
    await completeSchedule(db, schedule.id);
    return "skipped";
  }

  const claim = await claimScheduleOccurrence(db, schedule);
  if (!claim) {
    return "skipped";
  }

  const limits = await getOrgPlanLimitsWithDb(db, schedule.organizationId);
  const planFailure = recurringPlanFailure(limits, schedule.cronExpression, schedule.timeZone);
  if (planFailure) {
    await stopSchedule(db, schedule.id, planFailure);
    logError("scheduled.stopped_by_plan", new Error(planFailure), { scheduleId: schedule.id });
    return "failed";
  }

  const checkFailure = await runScheduleExecutionChecks(schedule);
  if (checkFailure) {
    await recordScheduleFailure(db, schedule.id, checkFailure);
    if (claim.exhausted) await completeSchedule(db, schedule.id);
    logError("scheduled.execution_check_failed", new Error(checkFailure), {
      scheduleId: schedule.id,
    });
    return "failed";
  }

  if (schedule.aiEnabled) {
    return processAiAutomationOccurrence(db, schedule, claim);
  }

  let content: ReturnType<typeof renderEmailContent>;
  try {
    const template = await resolveEmailTemplate(db, schedule.organizationId, schedule.templateId);
    const [org] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, schedule.organizationId))
      .limit(1);
    const orgName = org?.name ?? "";
    content = renderEmailContent(template, schedule.htmlBody, schedule.textBody, {
      name: orgName,
      email: schedule.fromAddress,
      company: orgName,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Cannot render the schedule content";
    await recordScheduleFailure(db, schedule.id, message);
    if (claim.exhausted) await completeSchedule(db, schedule.id);
    logError("scheduled.render_failed", error, { scheduleId: schedule.id });
    return "failed";
  }

  const [created] = await db
    .insert(emailMessages)
    .values({
      organizationId: schedule.organizationId,
      apiKeyId: null,
      idempotencyKey: `sched_${schedule.id}_run_${schedule.runCount + 1}_${Date.now()}`,
      fromAddress: schedule.fromAddress,
      replyToAddress: schedule.replyToAddress,
      toAddresses: schedule.toAddresses,
      subject: schedule.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody,
      tag: schedule.tag,
      metadata: schedule.metadata,
      isTest: schedule.isTest === true,
      scheduledAt: null,
      emailProviderId: schedule.emailProviderId ?? null,
      scheduleId: schedule.id,
      status: "queued",
      attemptCount: 0,
      totalCostMicros: "0",
    })
    .returning();

  if (!created) {
    await recordScheduleFailure(db, schedule.id, "Failed to create email message for occurrence");
    if (claim.exhausted) await completeSchedule(db, schedule.id);
    return "failed";
  }

  const send = await sendScheduledMessage(db, created.id);
  if (send.outcome === "skipped") {
    if (claim.exhausted) await completeSchedule(db, schedule.id);
    return "skipped";
  }

  await recordScheduleOutcome(db, schedule.id, send);
  if (claim.exhausted) await completeSchedule(db, schedule.id);
  return send.outcome;
}

/**
 * Runs an AI-assisted occurrence.
 *
 * The generated content is delivered by the automation engine (which reuses
 * the normal send pipeline). An occurrence that needs a human decision ends
 * as `awaiting_approval`: nothing is sent until an admin approves it in the
 * dashboard.
 */
async function processAiAutomationOccurrence(
  db: Db,
  schedule: ScheduleRow,
  claim: ScheduleClaim,
): Promise<ScheduledOutcome> {
  const result = await runAiAutomationOccurrence(db, schedule, claim.occurrenceAt);
  if (claim.exhausted) await completeSchedule(db, schedule.id);

  if (result.outcome === "sent") return "success";
  if (result.outcome === "pending_approval") return "awaiting_approval";
  if (result.outcome === "pending_reconciliation") return "pending_reconciliation";
  if (result.outcome === "skipped") return "skipped";

  const error = result.error ?? "The AI occurrence failed";
  await recordScheduleFailure(db, schedule.id, error);
  logError("scheduled.ai_automation_failed", new Error(error), { scheduleId: schedule.id });
  return "failed";
}

/**
 * Claims this occurrence by advancing `nextRunAt` before any work happens.
 * Two concurrent cron invocations select the same due row, but only one
 * conditional update matches the previous `nextRunAt`; the loser skips.
 * The trade-off is at-most-once: a crash after the claim skips the
 * occurrence instead of risking a duplicate delivery.
 */
async function claimScheduleOccurrence(
  db: Db,
  schedule: ScheduleRow,
): Promise<ScheduleClaim | null> {
  const occurrenceAt = schedule.nextRunAt ?? new Date().toISOString();
  let nextRunAt: string | null;
  try {
    const next = getNextRunInstant(schedule.cronExpression, new Date(), schedule.timeZone);
    nextRunAt = next ? next.toISOString() : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid cron expression";
    await db
      .update(emailSchedules)
      .set({
        status: "error",
        lastRunAt: new Date().toISOString(),
        lastRunStatus: "failed",
        lastRunError: message,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(emailSchedules.id, schedule.id));
    logError("scheduled.invalid_cron_expression", error, { scheduleId: schedule.id });
    return null;
  }

  const [claimed] = await db
    .update(emailSchedules)
    .set({ nextRunAt, updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(emailSchedules.id, schedule.id),
        eq(emailSchedules.status, "active"),
        schedule.nextRunAt
          ? eq(emailSchedules.nextRunAt, schedule.nextRunAt)
          : isNull(emailSchedules.nextRunAt),
      ),
    )
    .returning();

  return claimed ? { exhausted: nextRunAt === null, occurrenceAt } : null;
}

async function sendScheduledMessage(db: Db, messageId: string): Promise<SendOutcome> {
  try {
    const result = await processMessage(messageId);
    return { outcome: classifySendStatus(result.status), error: result.error };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scheduled send failed";
    await db
      .update(emailMessages)
      .set({ status: "failed", completedAt: new Date().toISOString() })
      .where(
        and(
          eq(emailMessages.id, messageId),
          inArray(emailMessages.status, ["queued", "scheduled", "sending"]),
        ),
      );
    logError("scheduled.message_processing_failed", error, { messageId });
    return { outcome: "failed", error: message };
  }
}

function classifySendStatus(status: string): ScheduledOutcome {
  if (status === "delivered") return "success";
  if (status === "pending_reconciliation") return "pending_reconciliation";
  if (status === "failed" || status === "all_providers_failed") return "failed";
  return "skipped";
}

async function recordScheduleOutcome(db: Db, scheduleId: string, send: SendOutcome): Promise<void> {
  const now = new Date().toISOString();
  if (send.outcome === "success") {
    await db
      .update(emailSchedules)
      .set({
        runCount: sql`${emailSchedules.runCount} + 1`,
        lastRunAt: now,
        lastRunStatus: "success",
        lastRunError: null,
        updatedAt: now,
      })
      .where(eq(emailSchedules.id, scheduleId));
    return;
  }

  await recordScheduleFailure(db, scheduleId, send.error ?? "Scheduled send failed");
}

async function recordScheduleFailure(
  db: Db,
  scheduleId: string,
  errorMessage: string,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .update(emailSchedules)
    .set({
      lastRunAt: now,
      lastRunStatus: "failed",
      lastRunError: errorMessage,
      updatedAt: now,
    })
    .where(eq(emailSchedules.id, scheduleId));
}

async function completeSchedule(db: Db, scheduleId: string): Promise<void> {
  await db
    .update(emailSchedules)
    .set({ status: "completed", updatedAt: new Date().toISOString() })
    .where(eq(emailSchedules.id, scheduleId));
}

async function stopSchedule(db: Db, scheduleId: string, errorMessage: string): Promise<void> {
  const now = new Date().toISOString();
  await db
    .update(emailSchedules)
    .set({
      status: "error",
      lastRunAt: now,
      lastRunStatus: "failed",
      lastRunError: errorMessage,
      updatedAt: now,
    })
    .where(eq(emailSchedules.id, scheduleId));
}

async function cancelPendingMessage(db: Db, messageId: string): Promise<void> {
  await db
    .update(emailMessages)
    .set({ status: "cancelled", completedAt: new Date().toISOString() })
    .where(and(eq(emailMessages.id, messageId), eq(emailMessages.status, "scheduled")));
}

async function failPendingMessage(db: Db, messageId: string): Promise<void> {
  await db
    .update(emailMessages)
    .set({ status: "failed", completedAt: new Date().toISOString() })
    .where(and(eq(emailMessages.id, messageId), eq(emailMessages.status, "scheduled")));
}

function hasReachedMaxRuns(schedule: ScheduleRow): boolean {
  return (
    schedule.maxRuns !== null &&
    schedule.maxRuns !== undefined &&
    schedule.runCount >= schedule.maxRuns
  );
}
