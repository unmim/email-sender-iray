"use server";

import { getDb } from "@/lib/db/db";
import {
  ActionError,
  isOrgAdmin,
  recordAudit,
  serialize,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { getExecutionById, rejectExecution } from "@/lib/ai/automation-records";
import { serializeAutomationExecution } from "./shared";
import type { SerializedAutomationExecution } from "./shared";

export interface RejectAutomationExecutionInput {
  organizationId: string;
  executionId: string;
}

/**
 * Discards a generated occurrence without sending it.
 *
 * Rejection is terminal for that occurrence: the conditional update means a
 * run that was already approved or rejected cannot be rejected again.
 */
export async function rejectAutomationExecution({
  organizationId,
  executionId,
}: RejectAutomationExecutionInput): Promise<SerializedAutomationExecution> {
  if (!organizationId || !executionId) {
    throw new ActionError("organizationId and executionId are required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembershipOrNotFound(organizationId, "Automation run");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can reject automation runs", "FORBIDDEN", 403);
  }

  const db = getDb();
  const execution = await getExecutionById(db, organizationId, executionId);
  if (!execution) {
    throw new ActionError("Automation run not found", "NOT_FOUND", 404);
  }
  if (execution.status !== "pending_approval") {
    throw new ActionError("This automation run is no longer awaiting approval", "CONFLICT", 409);
  }

  const rejected = await rejectExecution(db, execution.id, membership.userId);
  if (!rejected) {
    throw new ActionError("This automation run was already handled", "CONFLICT", 409);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "email_schedule.ai_occurrence_rejected",
    targetType: "email_schedule",
    targetId: execution.scheduleId,
    metadata: { executionId: execution.id },
  });

  const updated = await getExecutionById(db, organizationId, execution.id);
  if (!updated) {
    throw new ActionError("Automation run not found", "NOT_FOUND", 404);
  }

  return serialize(serializeAutomationExecution(updated));
}
