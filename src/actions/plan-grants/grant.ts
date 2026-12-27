"use server";

import { getDb } from "@/lib/db/db";
import { organizations } from "@/lib/db/schema";
import { ActionError, serialize, requireAdmin, recordAudit } from "../_lib";
import { eq } from "drizzle-orm";
import { grantPlan as issueGrant, parseGrantEndDate } from "@/lib/plan-grants";
import { isGrantablePlanSlug } from "@/lib/plans-data";
import type { PlanGrantView } from "./types";

interface GrantPlanInput {
  organizationId: string;
  planSlug: string;
  endsAt?: string | null;
  reason?: string | null;
}

/**
 * Issues a manual plan grant for an organization (platform admin only).
 *
 * The grant carries no Paddle identifiers, so the organization is never
 * charged for it. A previous grant for the same organization is revoked in the
 * same atomic batch.
 */
export async function grantPlan({
  organizationId,
  planSlug,
  endsAt,
  reason,
}: GrantPlanInput): Promise<PlanGrantView> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!planSlug) {
    throw new ActionError("planSlug is required", "VALIDATION_ERROR", 400);
  }
  if (!isGrantablePlanSlug(planSlug)) {
    throw new ActionError(`Plan '${planSlug}' cannot be granted manually`, "VALIDATION_ERROR", 400);
  }

  const session = await requireAdmin();

  const trimmedReason = reason?.trim() ? reason.trim() : null;
  if (trimmedReason && trimmedReason.length > 500) {
    throw new ActionError("Reason must be 500 characters or fewer", "VALIDATION_ERROR", 400);
  }

  let endsAtIso: string | null = null;
  if (endsAt && endsAt.trim()) {
    try {
      endsAtIso = parseGrantEndDate(endsAt);
    } catch (error: unknown) {
      throw new ActionError(
        error instanceof Error ? error.message : "Invalid end date",
        "VALIDATION_ERROR",
        400,
      );
    }
  }

  const [organization] = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!organization) {
    throw new ActionError("Organization not found", "NOT_FOUND", 404);
  }

  const startsAt = new Date().toISOString();
  const result = await issueGrant(db, {
    organizationId,
    planSlug,
    actorUserId: session.user.id,
    reason: trimmedReason,
    startsAt,
    endsAt: endsAtIso,
  });

  await recordAudit({
    organizationId,
    actorUserId: session.user.id,
    action: "admin.plan_grant_created",
    targetType: "plan_grant",
    targetId: result.grant.id,
    metadata: {
      planSlug,
      endsAt: endsAtIso,
      revokedGrantIds: result.revokedGrantIds,
    },
  });

  return serialize({
    id: result.grant.id,
    organizationId: result.grant.organizationId,
    organizationName: organization.name,
    planId: result.grant.planId,
    planSlug: result.plan.slug,
    planName: result.plan.name,
    reason: result.grant.reason,
    startsAt: result.grant.startsAt,
    endsAt: result.grant.endsAt,
    revokedAt: result.grant.revokedAt,
    createdAt: result.grant.createdAt,
  });
}
