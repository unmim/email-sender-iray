"use server";

import { getDb } from "@/lib/db/db";
import { emailSchedules } from "@/lib/db/schema";
import { ActionError, verifyOrgMembershipOrNotFound, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { getNextRunInstant } from "@/lib/cron";
import { assertActiveRecurringScheduleCap, assertRecurringInterval } from "@/lib/recurring-limits";

interface ResumeEmailScheduleInput {
  id: string;
  organizationId: string;
}

export async function resumeEmailSchedule({
  id,
  organizationId,
}: ResumeEmailScheduleInput): Promise<{ id: string }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembershipOrNotFound(organizationId, "Email schedule");
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can resume email schedules", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select({
      id: emailSchedules.id,
      status: emailSchedules.status,
      cronExpression: emailSchedules.cronExpression,
      timeZone: emailSchedules.timeZone,
    })
    .from(emailSchedules)
    .where(and(eq(emailSchedules.id, id), eq(emailSchedules.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new ActionError("Email schedule not found", "NOT_FOUND", 404);
  }

  if (existing.status !== "paused" && existing.status !== "error") {
    throw new ActionError(
      "Only paused or stopped schedules can be resumed",
      "VALIDATION_ERROR",
      400,
    );
  }

  await assertActiveRecurringScheduleCap(organizationId);
  await assertRecurringInterval(organizationId, existing.cronExpression, existing.timeZone);

  const nextRunAt = getNextRunInstant(existing.cronExpression, new Date(), existing.timeZone);

  const [result] = await db
    .update(emailSchedules)
    .set({
      status: "active",
      nextRunAt: nextRunAt ? nextRunAt.toISOString() : null,
      updatedAt: new Date().toISOString(),
    })
    .where(and(eq(emailSchedules.id, id), eq(emailSchedules.organizationId, organizationId)))
    .returning({ id: emailSchedules.id });

  if (!result) {
    throw new ActionError("Email schedule not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "email_schedule.resumed",
    targetType: "email_schedule",
    targetId: result.id,
  });

  return { id: result.id };
}
