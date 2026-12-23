"use server";

import { getDb } from "@/lib/db/db";
import { emailSchedules } from "@/lib/db/schema";
import { ActionError, verifyOrgMembershipOrNotFound, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";

interface PauseEmailScheduleInput {
  id: string;
  organizationId: string;
}

export async function pauseEmailSchedule({
  id,
  organizationId,
}: PauseEmailScheduleInput): Promise<{ id: string }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembershipOrNotFound(organizationId, "Email schedule");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can pause email schedules", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select({ id: emailSchedules.id, status: emailSchedules.status })
    .from(emailSchedules)
    .where(and(eq(emailSchedules.id, id), eq(emailSchedules.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new ActionError("Email schedule not found", "NOT_FOUND", 404);
  }

  if (existing.status !== "active") {
    throw new ActionError("Only active schedules can be paused", "VALIDATION_ERROR", 400);
  }

  const [result] = await db
    .update(emailSchedules)
    .set({ status: "paused", updatedAt: new Date().toISOString() })
    .where(and(eq(emailSchedules.id, id), eq(emailSchedules.organizationId, organizationId)))
    .returning({ id: emailSchedules.id });

  if (!result) {
    throw new ActionError("Email schedule not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "email_schedule.paused",
    targetType: "email_schedule",
    targetId: result.id,
  });

  return { id: result.id };
}
