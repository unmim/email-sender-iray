import { and, eq, inArray } from "drizzle-orm";
import { plans, subscriptions } from "./db/schema";
import type { Plan, Subscription, SubscriptionStatus } from "./db/schema";
import type { D1Db } from "./db/d1-client";

export const ENTITLED_SUBSCRIPTION_STATUSES: SubscriptionStatus[] = ["active", "past_due"];

export interface ActivePlanForOrg {
  subscription: Subscription;
  plan: Plan;
}

/**
 * Paddle-only entitlement lookup.
 *
 * Manual plan grants are deliberately NOT considered here: this query feeds
 * the billing paths, and a grant must never be chargeable. Entitlement
 * resolution for feature limits lives in `src/lib/plan-entitlement.ts`.
 */
export async function fetchActivePlanForOrg(
  db: D1Db,
  organizationId: string,
): Promise<ActivePlanForOrg | null> {
  const [row] = await db
    .select({ subscription: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(
      and(
        eq(subscriptions.organizationId, organizationId),
        inArray(subscriptions.status, ENTITLED_SUBSCRIPTION_STATUSES),
      ),
    )
    .limit(1);
  return row ?? null;
}
