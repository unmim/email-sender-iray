"use server";

import { getDb } from "@/lib/db/db";
import { usageLedger } from "@/lib/db/schema";
import type { UsageLedgerEntry } from "@/lib/db/schema";
import { ActionError, serialize, requireAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";

interface CreateUsageLedgerInput {
  organizationId: string;
  periodStart: string;
  periodEnd: string;
  emailsSent?: number;
  totalCostMicros?: string;
  planIncludedVolume?: number;
  overageCount?: number;
}

export async function createUsageLedger({
  organizationId,
  periodStart,
  periodEnd,
  emailsSent = 0,
  totalCostMicros = "0",
  planIncludedVolume = 0,
  overageCount = 0,
}: CreateUsageLedgerInput): Promise<UsageLedgerEntry> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!periodStart) {
    throw new ActionError("periodStart is required", "VALIDATION_ERROR", 400);
  }
  if (!periodEnd) {
    throw new ActionError("periodEnd is required", "VALIDATION_ERROR", 400);
  }

  const session = await requireAdmin();

  const [existing] = await db
    .select({ id: usageLedger.id })
    .from(usageLedger)
    .where(
      and(eq(usageLedger.organizationId, organizationId), eq(usageLedger.periodStart, periodStart)),
    )
    .limit(1);

  if (existing) {
    throw new ActionError("A usage ledger entry already exists for this period", "CONFLICT", 409);
  }

  const [result] = await db
    .insert(usageLedger)
    .values({
      organizationId,
      periodStart,
      periodEnd,
      emailsSent,
      totalCostMicros,
      planIncludedVolume,
      overageCount,
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create usage ledger entry", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: session.user.id,
    action: "admin.usage_ledger_created",
    targetType: "usage_ledger",
    targetId: result.id,
    metadata: { periodStart, emailsSent },
  });

  return serialize(result);
}
