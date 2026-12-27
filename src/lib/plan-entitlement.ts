/**
 * Effective plan resolution for an organization.
 *
 * Precedence:
 *   1. An entitled Paddle subscription (`active` or `past_due`) wins outright.
 *   2. Otherwise an active manual grant applies (not revoked, started, not expired).
 *   3. Otherwise the organization is on the Free tier.
 *
 * A paid subscription SHADOWS a grant without destroying it: when the
 * subscription lapses the grant resumes. Billing never sees a grant — a charge
 * is only ever attached to an organization with an active subscription, which
 * a granted organization has not.
 *
 * This module is jobs-safe: no React, no Next.js imports, relative paths only.
 */

import { fetchActivePlanForOrg } from "./plan-queries";
import { fetchActiveGrantForOrg } from "./plan-grants";
import { FREE_PLAN_INCLUDED_VOLUME, PLANS_SEED } from "./plans-data";
import type { Plan, PlanGrant, Subscription } from "./db/schema";
import type { D1Db } from "./db/d1-client";

export type PlanEntitlementSource = "subscription" | "manual_grant" | "free";

export interface PlanEntitlement {
  source: PlanEntitlementSource;
  plan: Plan;
  includedVolume: number;
  subscription: Subscription | null;
  grant: PlanGrant | null;
}

const FREE_PLAN_SEED = PLANS_SEED.find((plan) => plan.slug === "free");

/**
 * The Free tier, synthesized from the canonical seed data. It mirrors
 * `FREE_PLAN_LIMITS` in `src/lib/plan-limits.ts`, which is derived from the
 * same seed rows.
 */
export const FREE_PLAN: Plan = {
  id: "free",
  slug: "free",
  name: "Free",
  priceMicros: "0",
  includedVolume: FREE_PLAN_INCLUDED_VOLUME,
  overagePricePerEmailMicros: "0",
  features: FREE_PLAN_SEED?.features ?? "{}",
  isActive: true,
  createdAt: "1970-01-01T00:00:00.000Z",
};

export async function resolvePlanEntitlement(
  db: D1Db,
  organizationId: string,
  now: Date = new Date(),
): Promise<PlanEntitlement> {
  const subscribed = await fetchActivePlanForOrg(db, organizationId);
  if (subscribed) {
    return {
      source: "subscription",
      plan: subscribed.plan,
      includedVolume: subscribed.plan.includedVolume,
      subscription: subscribed.subscription,
      grant: null,
    };
  }

  const granted = await fetchActiveGrantForOrg(db, organizationId, now);
  if (granted) {
    return {
      source: "manual_grant",
      plan: granted.plan,
      includedVolume: granted.plan.includedVolume,
      subscription: null,
      grant: granted.grant,
    };
  }

  return {
    source: "free",
    plan: FREE_PLAN,
    includedVolume: FREE_PLAN_INCLUDED_VOLUME,
    subscription: null,
    grant: null,
  };
}
