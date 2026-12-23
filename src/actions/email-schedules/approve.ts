"use server";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/db";
import { emailSchedules } from "@/lib/db/schema";
import {
  ActionError,
  isOrgAdmin,
  recordAudit,
  serialize,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import {
  claimExecutionForApproval,
  getExecutionById,
  updateExecutionStatus,
} from "@/lib/ai/automation-records";
import { automationIdempotencyKey, deliverGeneratedContent } from "@/lib/ai/automation-runner";
import { runScheduleExecutionChecks } from "@/lib/schedule-execution-checks";
import { serializeAutomationExecution } from "./shared";
import type { SerializedAutomationExecution } from "./shared";

export interface ApproveAutomationExecutionInput {
  organizationId: string;
  executionId: string;
}

/**
 * Sends one generated occurrence after a human approved it.
 *
 * Approval is not a bypass: the send gates (plan quota, sender domain,
 * suppression list, provider usability) run again here, and the occurrence is
 * claimed atomically so two admins can never send the same run twice.
 */
export async function approveAutomationExecution({
  organizationId,
  executionId,
}: ApproveAutomationExecutionInput): Promise<SerializedAutomationExecution> {
  if (!organizationId || !executionId) {
    throw new ActionError("organizationId and executionId are required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembershipOrNotFound(organizationId, "Automation run");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can approve automation runs", "FORBIDDEN", 403);
  }

  const db = getDb();
  const execution = await getExecutionById(db, organizationId, executionId);
  if (!execution) {
    throw new ActionError("Automation run not found", "NOT_FOUND", 404);
  }
  if (execution.status !== "pending_approval") {
    throw new ActionError("This automation run is no longer awaiting approval", "CONFLICT", 409);
  }
  if (!execution.subject || !execution.body) {
    throw new ActionError("The generated draft is incomplete and cannot be sent", "CONFLICT", 409);
  }

  const [schedule] = await db
    .select()
    .from(emailSchedules)
    .where(
      and(
        eq(emailSchedules.id, execution.scheduleId),
        eq(emailSchedules.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!schedule) {
    throw new ActionError("The schedule for this run no longer exists", "NOT_FOUND", 404);
  }
  if (schedule.status !== "active") {
    throw new ActionError(
      "This schedule is not active. Resume it before approving this run",
      "CONFLICT",
      409,
    );
  }
  if (schedule.maxRuns !== null && schedule.runCount >= schedule.maxRuns) {
    throw new ActionError("This schedule has reached its run limit", "CONFLICT", 409);
  }

  const claimed = await claimExecutionForApproval(db, execution.id, membership.userId);
  if (!claimed) {
    throw new ActionError("This automation run was already handled", "CONFLICT", 409);
  }

  const checkFailure = await runScheduleExecutionChecks(schedule);
  if (checkFailure) {
    await updateExecutionStatus(db, execution.id, "failed", { error: checkFailure });
    await recordAudit({
      organizationId,
      actorUserId: membership.userId,
      action: "email_schedule.ai_occurrence_blocked",
      targetType: "email_schedule",
      targetId: schedule.id,
      metadata: { executionId: execution.id, error: checkFailure },
    });
    throw new ActionError(checkFailure, "SCHEDULE_EXECUTION_BLOCKED", 409);
  }

  const delivery = await deliverGeneratedContent(
    db,
    schedule,
    { subject: execution.subject, body: execution.body },
    {
      occurrenceAt: execution.occurrenceAt,
      idempotencyKey: automationIdempotencyKey(schedule.id, execution.occurrenceAt),
    },
  );

  await updateExecutionStatus(db, execution.id, delivery.status, {
    messageId: delivery.messageId,
    error: delivery.error,
  });

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "email_schedule.ai_occurrence_approved",
    targetType: "email_schedule",
    targetId: schedule.id,
    metadata: {
      executionId: execution.id,
      messageId: delivery.messageId,
      outcome: delivery.status,
      error: delivery.error,
    },
  });

  if (delivery.status !== "sent") {
    throw new ActionError(
      delivery.error ?? "The approved run could not be sent",
      "SCHEDULE_SEND_FAILED",
      502,
    );
  }

  const updated = await getExecutionById(db, organizationId, execution.id);
  if (!updated) {
    throw new ActionError("Automation run not found", "NOT_FOUND", 404);
  }

  return serialize(serializeAutomationExecution(updated, schedule.name));
}
