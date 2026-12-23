"use server";

import { getDb } from "@/lib/db/db";
import { usageLedger } from "@/lib/db/schema";
import type { UsageLedgerEntry } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership } from "../_lib";
import { eq, and } from "drizzle-orm";

interface GetUsageLedgerInput {
  organizationId: string;
  periodStart?: string;
}

export async function getUsageLedger({
  organizationId,
  periodStart,
}: GetUsageLedgerInput): Promise<UsageLedgerEntry[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const conditions = [eq(usageLedger.organizationId, organizationId)];
  if (periodStart) conditions.push(eq(usageLedger.periodStart, periodStart));

  const results = await db
    .select()
    .from(usageLedger)
    .where(and(...conditions));

  return serialize(results);
}
