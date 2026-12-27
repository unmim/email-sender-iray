"use server";

import { getDb } from "@/lib/db/db";
import { plans, subscriptions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { signCheckoutToken } from "@/lib/billing/checkout-token";
import { SELF_SERVE_PLAN_SLUGS, getPaddlePriceIdForPlanSlug } from "@/lib/paddle/config";
import {
  cancelPaddleSubscription,
  createCheckoutTransaction,
  updatePaddleSubscriptionPrice,
} from "@/lib/paddle/client";

interface StartCheckoutInput {
  organizationId: string;
  planSlug: string;
}

export type StartCheckoutResult =
  | { mode: "checkout"; checkoutUrl: string; transactionId: string }
  | { mode: "plan_changed"; planSlug: string };

export async function startCheckout({
  organizationId,
  planSlug,
}: StartCheckoutInput): Promise<StartCheckoutResult> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!planSlug) {
    throw new ActionError("planSlug is required", "VALIDATION_ERROR", 400);
  }
  if (!SELF_SERVE_PLAN_SLUGS.includes(planSlug)) {
    throw new ActionError(
      `Plan '${planSlug}' is not available for self-serve checkout`,
      "VALIDATION_ERROR",
      400,
    );
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage subscriptions", "FORBIDDEN", 403);
  }

  const priceId = getPaddlePriceIdForPlanSlug(planSlug);
  if (!priceId) {
    throw new ActionError(
      `Checkout is not configured for plan '${planSlug}' (missing PADDLE_PRICE_ID env var)`,
      "VALIDATION_ERROR",
      400,
    );
  }

  const [planRow] = await db
    .select({ id: plans.id })
    .from(plans)
    .where(eq(plans.slug, planSlug))
    .limit(1);
  if (!planRow) {
    throw new ActionError("Plan not found", "NOT_FOUND", 404);
  }

  const [existing] = await db
    .select({
      id: subscriptions.id,
      paddleSubscriptionId: subscriptions.paddleSubscriptionId,
      status: subscriptions.status,
      planId: subscriptions.planId,
    })
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, organizationId))
    .limit(1);

  const hasActiveSubscription =
    existing !== undefined &&
    (existing.status === "active" || existing.status === "past_due") &&
    Boolean(existing.paddleSubscriptionId);

  if (hasActiveSubscription) {
    if (existing.planId === planRow.id) {
      throw new ActionError("You are already subscribed to this plan", "CONFLICT", 409);
    }

    try {
      await updatePaddleSubscriptionPrice({
        subscriptionId: existing.paddleSubscriptionId as string,
        priceId,
      });
    } catch (error) {
      throw new ActionError(
        "Failed to change plan at Paddle: " +
          (error instanceof Error ? error.message : "Unknown error"),
        "INTERNAL_ERROR",
        500,
      );
    }

    await recordAudit({
      organizationId,
      actorUserId: membership.userId,
      action: "billing.plan_change_requested",
      targetType: "subscription",
      targetId: existing.id,
      metadata: { planSlug },
    });

    return serialize({ mode: "plan_changed", planSlug });
  }

  const token = await signCheckoutToken({ organizationId, planSlug });

  let transaction;
  try {
    transaction = await createCheckoutTransaction({
      priceId,
      customData: { t: token },
    });
  } catch (error) {
    throw new ActionError(
      "Failed to create Paddle checkout: " +
        (error instanceof Error ? error.message : "Unknown error"),
      "INTERNAL_ERROR",
      500,
    );
  }

  const checkoutUrl = transaction.checkout?.url;
  if (!checkoutUrl) {
    throw new ActionError("Paddle checkout did not return a checkout URL", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "billing.checkout_started",
    targetType: "subscription",
    targetId: transaction.id,
    metadata: { planSlug },
  });

  return serialize({
    mode: "checkout",
    checkoutUrl,
    transactionId: transaction.id,
  });
}

interface CancelSubscriptionInput {
  organizationId: string;
}

export async function cancelSubscriptionAtPeriodEnd({
  organizationId,
}: CancelSubscriptionInput): Promise<{ success: boolean }> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage subscriptions", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select({
      id: subscriptions.id,
      paddleSubscriptionId: subscriptions.paddleSubscriptionId,
      status: subscriptions.status,
    })
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, organizationId))
    .limit(1);

  if (!existing || !existing.paddleSubscriptionId) {
    throw new ActionError("No subscription to cancel", "NOT_FOUND", 404);
  }
  if (existing.status !== "active" && existing.status !== "past_due") {
    throw new ActionError("Subscription is not in a cancellable state", "CONFLICT", 409);
  }

  try {
    await cancelPaddleSubscription({
      subscriptionId: existing.paddleSubscriptionId,
      effectiveFrom: "next_billing_period",
    });
  } catch (error) {
    throw new ActionError(
      "Failed to cancel subscription at Paddle: " +
        (error instanceof Error ? error.message : "Unknown error"),
      "INTERNAL_ERROR",
      500,
    );
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "billing.cancel_requested",
    targetType: "subscription",
    targetId: existing.id,
    metadata: { effectiveFrom: "next_billing_period" },
  });

  return serialize({ success: true });
}
