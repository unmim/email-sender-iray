"use server";

import { getDb } from "@/lib/db/db";
import { ActionError, serialize, verifyOrgMembership } from "../_lib";
import { resolvePlanEntitlement } from "@/lib/plan-entitlement";
import type { PlanEntitlementSource } from "@/lib/plan-entitlement";

interface GetPlanEntitlementInput {
  organizationId: string;
}

export interface PlanEntitlementView {
  source: PlanEntitlementSource;
  planSlug: string;
  planName: string;
  includedVolume: number;
  grantEndsAt: string | null;
  subscriptionStatus: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
}

/**
 * The organization's effective plan: an entitled subscription, an active
 * manual grant, or the Free tier.
 */
export async function getPlanEntitlement({
  organizationId,
}: GetPlanEntitlementInput): Promise<PlanEntitlementView> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const entitlement = await resolvePlanEntitlement(db, organizationId);

  return serialize({
    source: entitlement.source,
    planSlug: entitlement.plan.slug,
    planName: entitlement.plan.name,
    includedVolume: entitlement.includedVolume,
    grantEndsAt: entitlement.grant?.endsAt ?? null,
    subscriptionStatus: entitlement.subscription?.status ?? null,
    currentPeriodStart: entitlement.subscription?.currentPeriodStart ?? null,
    currentPeriodEnd: entitlement.subscription?.currentPeriodEnd ?? null,
  });
}
