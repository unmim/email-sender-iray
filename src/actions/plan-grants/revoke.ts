"use server";

import { getDb } from "@/lib/db/db";
import { ActionError, serialize, requireAdmin, recordAudit } from "../_lib";
import { revokePlanGrant as revokeGrantRow } from "@/lib/plan-grants";
import type { RevokedPlanGrantView } from "./types";

interface RevokePlanGrantInput {
  grantId: string;
}

/**
 * Revokes a manual plan grant (platform admin only). The organization falls
 * back to its paid subscription if it has one, otherwise to the Free tier.
 */
export async function revokePlanGrant({
  grantId,
}: RevokePlanGrantInput): Promise<RevokedPlanGrantView> {
  const db = getDb();
  if (!grantId) {
    throw new ActionError("grantId is required", "VALIDATION_ERROR", 400);
  }

  const session = await requireAdmin();

  const revoked = await revokeGrantRow(db, grantId, session.user.id);

  await recordAudit({
    organizationId: revoked.organizationId,
    actorUserId: session.user.id,
    action: "admin.plan_grant_revoked",
    targetType: "plan_grant",
    targetId: revoked.id,
    metadata: { planId: revoked.planId },
  });

  return serialize({
    id: revoked.id,
    organizationId: revoked.organizationId,
    planId: revoked.planId,
    revokedAt: revoked.revokedAt,
  });
}
