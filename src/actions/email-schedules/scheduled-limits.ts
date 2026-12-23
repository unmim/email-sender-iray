"use server";

import { getDb } from "@/lib/db/db";
import { emailMessages } from "@/lib/db/schema";
import { ActionError, verifyOrgMembership } from "../_lib";
import { eq, count, and } from "drizzle-orm";
import { getOrgPlanLimits, isUnlimited } from "@/lib/plan-limits";

export interface ScheduledEmailLimits {
  maxPendingScheduledEmails: number;
  maxScheduleHorizonDays: number;
  pendingScheduledCount: number;
  remainingPendingSlots: number | null;
}

export async function getScheduledEmailLimits({
  organizationId,
}: {
  organizationId: string;
}): Promise<ScheduledEmailLimits> {
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const limits = await getOrgPlanLimits(organizationId);
  const db = getDb();

  const [pending] = await db
    .select({ value: count() })
    .from(emailMessages)
    .where(
      and(eq(emailMessages.organizationId, organizationId), eq(emailMessages.status, "scheduled")),
    );

  const pendingCount = pending?.value ?? 0;
  const maxPendingScheduledEmails = limits.maxPendingScheduledEmails;
  const remaining = isUnlimited(maxPendingScheduledEmails)
    ? null
    : Math.max(0, maxPendingScheduledEmails - pendingCount);

  return {
    maxPendingScheduledEmails,
    maxScheduleHorizonDays: limits.maxScheduleHorizonDays,
    pendingScheduledCount: pendingCount,
    remainingPendingSlots: remaining,
  };
}
