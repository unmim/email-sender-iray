"use server";

import { getDb } from "@/lib/db/db";
import { suppressions } from "@/lib/db/schema";
import type { Suppression } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, and, desc } from "drizzle-orm";
import { SuppressionReason } from "@/lib/db/schema";

interface GetSuppressionInput {
  id?: string;
  organizationId?: string;
}

export async function getSuppression({
  id,
  organizationId,
}: GetSuppressionInput): Promise<Suppression | Suppression[]> {
  const db = getDb();
  if (id) {
    const [result] = await db.select().from(suppressions).where(eq(suppressions.id, id)).limit(1);

    if (!result) {
      throw new ActionError("Suppression not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Suppression");

    return serialize(result);
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(suppressions)
    .where(eq(suppressions.organizationId, organizationId))
    .orderBy(desc(suppressions.createdAt));

  return serialize(results);
}

interface ListSuppressionsInput {
  organizationId: string;
  reason?: SuppressionReason;
  limit?: number;
  offset?: number;
}

export async function listSuppressions({
  organizationId,
  reason,
  limit = 50,
  offset = 0,
}: ListSuppressionsInput): Promise<Suppression[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const conditions = [eq(suppressions.organizationId, organizationId)];
  if (reason) conditions.push(eq(suppressions.reason, reason));

  const results = await db
    .select()
    .from(suppressions)
    .where(and(...conditions))
    .orderBy(desc(suppressions.createdAt))
    .limit(limit)
    .offset(offset);

  return serialize(results);
}
