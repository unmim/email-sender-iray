"use server";

import { getDb } from "@/lib/db/db";
import { usageLedger } from "@/lib/db/schema";
import type { UsageLedgerEntry } from "@/lib/db/schema";
import { ActionError, serialize, requireAdmin, recordAudit } from "../_lib";
import { eq } from "drizzle-orm";

interface UpdateUsageLedgerInput {
  id: string;
  data: {
    emailsSent?: number;
    totalCostMicros?: string;
    planIncludedVolume?: number;
    overageCount?: number;
  };
}

export async function updateUsageLedger({
  id,
  data,
}: UpdateUsageLedgerInput): Promise<UsageLedgerEntry> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const session = await requireAdmin();

  const [existing] = await db
    .select({ organizationId: usageLedger.organizationId })
    .from(usageLedger)
    .where(eq(usageLedger.id, id))
    .limit(1);

  if (!existing) {
    throw new ActionError("Usage ledger entry not found", "NOT_FOUND", 404);
  }

  const updates: Record<string, unknown> = {};
  if (data.emailsSent !== undefined) updates.emailsSent = data.emailsSent;
  if (data.totalCostMicros !== undefined) updates.totalCostMicros = data.totalCostMicros;
  if (data.planIncludedVolume !== undefined) updates.planIncludedVolume = data.planIncludedVolume;
  if (data.overageCount !== undefined) updates.overageCount = data.overageCount;

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const changedFields = Object.keys(updates);
  updates.updatedAt = new Date().toISOString();

  const [result] = await db
    .update(usageLedger)
    .set(updates)
    .where(eq(usageLedger.id, id))
    .returning();

  if (!result) {
    throw new ActionError("Usage ledger entry not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId: existing.organizationId,
    actorUserId: session.user.id,
    action: "admin.usage_ledger_corrected",
    targetType: "usage_ledger",
    targetId: id,
    metadata: { fields: changedFields },
  });

  return serialize(result);
}
