"use server";

import {
  ActionError,
  serialize,
  verifyOrgMembershipOrNotFound,
  isOrgAdmin,
  recordAudit,
} from "../_lib";
import { DomainError } from "@/domain/errors";
import { cancelOneTimeSchedule } from "@/lib/scheduling/read-one-time-schedules";

interface CancelScheduledEmailInput {
  id: string;
  organizationId: string;
}

export async function cancelScheduledEmail({
  id,
  organizationId,
}: CancelScheduledEmailInput): Promise<{ id: string }> {
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembershipOrNotFound(organizationId, "Email message");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can cancel scheduled emails", "FORBIDDEN", 403);
  }

  let schedule;
  try {
    schedule = await cancelOneTimeSchedule(organizationId, id);
  } catch (error) {
    if (error instanceof ActionError) throw error;
    if (error instanceof DomainError) {
      throw new ActionError(error.message, error.code, error.statusCode);
    }
    throw error;
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "message.scheduled_cancelled",
    targetType: "email_message",
    targetId: schedule.id,
    metadata: { previousStatus: "scheduled" },
  });

  return serialize({ id: schedule.id });
}
