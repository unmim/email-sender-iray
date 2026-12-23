"use server";

import { getDb } from "@/lib/db/db";
import { suppressions } from "@/lib/db/schema";
import type { Suppression } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { SuppressionReason } from "@/lib/db/schema";

interface CreateSuppressionInput {
  organizationId: string;
  emailAddress: string;
  reason: SuppressionReason;
  sourceProviderId?: string;
  sourceEventId?: string;
  note?: string;
}

export async function createSuppression({
  organizationId,
  emailAddress,
  reason,
  sourceProviderId,
  sourceEventId,
  note,
}: CreateSuppressionInput): Promise<Suppression> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!emailAddress || typeof emailAddress !== "string") {
    throw new ActionError("emailAddress is required", "VALIDATION_ERROR", 400);
  }
  if (!reason) {
    throw new ActionError("reason is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage suppressions", "FORBIDDEN", 403);
  }

  const trimmedEmail = emailAddress.trim().toLowerCase();

  const [existing] = await db
    .select({ id: suppressions.id })
    .from(suppressions)
    .where(
      and(
        eq(suppressions.organizationId, organizationId),
        eq(suppressions.emailAddress, trimmedEmail),
      ),
    )
    .limit(1);

  if (existing) {
    throw new ActionError("This email address is already suppressed", "CONFLICT", 409);
  }

  const [result] = await db
    .insert(suppressions)
    .values({
      organizationId,
      emailAddress: trimmedEmail,
      reason,
      sourceProviderId: sourceProviderId || null,
      sourceEventId: sourceEventId || null,
      note: note || null,
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create suppression", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "suppression.created",
    targetType: "suppression",
    targetId: result.id,
    metadata: { emailAddress: result.emailAddress, reason: result.reason },
  });

  return serialize(result);
}
