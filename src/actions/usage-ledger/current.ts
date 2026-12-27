"use server";

import { getDb } from "@/lib/db/db";
import { usageLedger } from "@/lib/db/schema";
import type { UsageLedgerEntry } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership } from "../_lib";
import { eq, and } from "drizzle-orm";

interface GetCurrentUsageInput {
  organizationId: string;
}

export type CurrentUsage = Pick<
  UsageLedgerEntry,
  | "periodStart"
  | "periodEnd"
  | "emailsSent"
  | "totalCostMicros"
  | "planIncludedVolume"
  | "overageCount"
>;

export async function getCurrentUsage({
  organizationId,
}: GetCurrentUsageInput): Promise<CurrentUsage | null> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

  const [entry] = await db
    .select({
      periodStart: usageLedger.periodStart,
      periodEnd: usageLedger.periodEnd,
      emailsSent: usageLedger.emailsSent,
      totalCostMicros: usageLedger.totalCostMicros,
      planIncludedVolume: usageLedger.planIncludedVolume,
      overageCount: usageLedger.overageCount,
    })
    .from(usageLedger)
    .where(
      and(eq(usageLedger.organizationId, organizationId), eq(usageLedger.periodStart, periodStart)),
    )
    .limit(1);

  if (!entry) {
    return null;
  }

  return serialize(entry);
}
