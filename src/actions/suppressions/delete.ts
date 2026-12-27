"use server";

import { getDb } from "@/lib/db/db";
import { suppressions } from "@/lib/db/schema";
import type { Suppression } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";

interface DeleteSuppressionInput {
  id: string;
  organizationId: string;
}

export async function deleteSuppression({
  id,
  organizationId,
}: DeleteSuppressionInput): Promise<Suppression> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage suppressions", "FORBIDDEN", 403);
  }

  const [result] = await db
    .delete(suppressions)
    .where(and(eq(suppressions.id, id), eq(suppressions.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Suppression not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "suppression.deleted",
    targetType: "suppression",
    targetId: id,
    metadata: { emailAddress: result.emailAddress, reason: result.reason },
  });

  return serialize(result);
}
