/**
 * Paddle webhook event processing.
 *
 * Maps Paddle Billing subscription lifecycle events onto the local
 * `subscriptions` table.
 *
 * Trust model (security-critical):
 * - `custom_data` is attacker-controllable: the hosted checkout page is
 *   public and a buyer can open a checkout with modified custom_data that
 *   Paddle later echoes in webhooks. ESIray therefore NEVER trusts raw
 *   `custom_data.organizationId` / `planSlug`.
 * - Organization binding: the HMAC-signed checkout token (`custom_data.t`,
 *   minted by `startCheckout`, verified by `verifyCheckoutToken`) — falling
 *   back to an EXISTING local subscription matched by Paddle subscription id
 *   or customer id (covers admin corrections and re-checkouts).
 * - Plan entitlement: derived server-side from the price the customer is
 *   actually paying (`data.items[].price.id` mapped via PADDLE_PRICE_ID_*
 *   env vars). The token's planSlug is only a fallback when the price is
 *   not configured. A buyer cannot escalate plans by editing custom_data.
 *
 * Cancel semantics: `scheduled_change.action === "cancel"` (a cancel
 * scheduled for period end) KEEPS the current status — entitlement
 * continues until Paddle sends status `canceled` / a `subscription.canceled`
 * event at the effective date.
 *
 * Ordering semantics: Paddle does not guarantee the delivery order of its
 * webhooks. Every state change is applied through the ordering-aware
 * services in `src/lib/services/paddle.ts`, which only let a strictly newer
 * event change the stored state — an older or repeated delivery is recorded
 * as `skipped-out-of-order` and changes nothing.
 */

import { getDb } from "@/lib/db/db";
import { organizations, plans } from "@/lib/db/schema";
import type { SubscriptionStatus } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import type {
  PaddleSubscriptionData,
  PaddleTransactionData,
  PaddleEvent as PaddleWebhookEvent,
} from "@/lib/paddle/types";
import {
  applySubscriptionEventInternal,
  applySubscriptionStatusInternal,
  findSubscriptionByCustomerIdInternal,
  findSubscriptionByPaddleIdInternal,
  type SubscriptionApplyReason,
} from "@/lib/services/paddle";
import { verifyCheckoutToken } from "@/lib/billing/checkout-token";
import { getPlanSlugForPaddlePriceId } from "@/lib/paddle/config";
import { parsePaddleOccurredAt } from "@/lib/paddle/event-order";
import { logError, logWarn } from "@/lib/logging";

const SUBSCRIPTION_EVENT_TYPES = new Set([
  "subscription.created",
  "subscription.activated",
  "subscription.updated",
  "subscription.resumed",
  "subscription.trialing",
  "subscription.past_due",
  "subscription.paused",
  "subscription.canceled",
]);

export interface PaddleEventProcessingResult {
  organizationId: string | null;
  action: string;
}

/**
 * The ordering watermark of an event.
 *
 * Paddle does not guarantee the delivery order of its webhooks, so every
 * event carries the moment it happened. An event whose timestamp cannot be
 * parsed is never applied — it would overwrite a state it cannot be ordered
 * against.
 */
function eventOrder<TData>(event: PaddleWebhookEvent<TData>): {
  paddleEventId: string;
  paddleEventOccurredAt: string;
  paddleEventEpochMs: number;
} | null {
  const epochMs = parsePaddleOccurredAt(event.occurred_at);
  if (epochMs === null) return null;
  return {
    paddleEventId: event.event_id,
    paddleEventOccurredAt: event.occurred_at,
    paddleEventEpochMs: epochMs,
  };
}

/** The recorded action of an event that was deliberately not applied. */
function skippedAction(reason: SubscriptionApplyReason): string {
  if (reason === "terminal") return "skipped-terminal-status";
  if (reason === "missing") return "skipped-no-subscription";
  return "skipped-out-of-order";
}

function mapPaddleStatus(paddleStatus: string | undefined): SubscriptionStatus {
  switch (paddleStatus) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
      return "past_due";
    case "paused":
      return "paused";
    case "canceled":
      return "canceled";
    case undefined:
      return "active";
    default:
      logError(
        "paddle.unknown_subscription_status",
        new Error(
          `Unknown subscription status '${paddleStatus}' — entitlement is withheld until Paddle reports a status ESIray understands`,
        ),
      );
      return "paused";
  }
}

async function organizationExists(organizationId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return row !== undefined;
}

async function findPlanBySlug(
  planSlug: string,
): Promise<{ id: string; includedVolume: number } | null> {
  const db = getDb();
  const [row] = await db
    .select({ id: plans.id, includedVolume: plans.includedVolume })
    .from(plans)
    .where(eq(plans.slug, planSlug))
    .limit(1);
  return row ?? null;
}

async function resolveOrganizationId(data: PaddleSubscriptionData): Promise<string | null> {
  const tokenPayload = await verifyCheckoutToken(data.custom_data?.t);

  if (tokenPayload && (await organizationExists(tokenPayload.organizationId))) {
    return tokenPayload.organizationId;
  }

  const bySubscriptionId = data.id ? await findSubscriptionByPaddleIdInternal(data.id) : null;
  if (bySubscriptionId) return bySubscriptionId.organizationId;

  const byCustomerId = data.customer_id
    ? await findSubscriptionByCustomerIdInternal(data.customer_id)
    : null;
  if (byCustomerId) return byCustomerId.organizationId;

  if (data.custom_data?.organizationId) {
    logWarn("paddle.untrusted_custom_data_ignored");
  }

  return null;
}

async function resolvePlan(
  data: PaddleSubscriptionData,
): Promise<{ id: string; includedVolume: number } | null> {
  for (const item of data.items ?? []) {
    const priceId = item.price?.id;
    if (!priceId) continue;
    const planSlug = getPlanSlugForPaddlePriceId(priceId);
    if (planSlug) {
      const plan = await findPlanBySlug(planSlug);
      if (plan) return plan;
    }
  }

  const tokenPayload = await verifyCheckoutToken(data.custom_data?.t);
  if (tokenPayload) {
    const plan = await findPlanBySlug(tokenPayload.planSlug);
    if (plan) return plan;
  }

  return null;
}

async function handleSubscriptionEvent(
  event: PaddleWebhookEvent<PaddleSubscriptionData>,
): Promise<PaddleEventProcessingResult> {
  const data = event.data;

  const order = eventOrder(event);
  if (!order) {
    logError(
      "paddle.invalid_occurred_at",
      new Error("Unusable occurred_at — the subscription state is left untouched"),
      { eventType: event.event_type },
    );
    return { organizationId: null, action: "skipped-invalid-occurred-at" };
  }

  const organizationId = await resolveOrganizationId(data);

  if (!organizationId) {
    logWarn("paddle.subscription_organization_missing", {
      eventType: event.event_type,
      subscriptionId: data.id,
    });
    return { organizationId: null, action: "skipped-no-organization" };
  }

  const status = mapPaddleStatus(data.status);
  const resolvedPlan = await resolvePlan(data);
  const existing = await findSubscriptionByPaddleIdInternal(data.id);

  if (resolvedPlan) {
    const result = await applySubscriptionEventInternal({
      organizationId,
      paddleSubscriptionId: data.id,
      paddleCustomerId: data.customer_id ?? existing?.paddleCustomerId ?? "",
      planId: resolvedPlan.id,
      includedVolume: resolvedPlan.includedVolume,
      status,
      currentPeriodStart: data.current_billing_period?.starts_at ?? null,
      currentPeriodEnd: data.current_billing_period?.ends_at ?? null,
      ...order,
    });

    if (!result.applied) {
      return {
        organizationId: result.subscription?.organizationId ?? organizationId,
        action: skippedAction(result.reason),
      };
    }

    return {
      organizationId: result.subscription?.organizationId ?? organizationId,
      action: `subscription-${status}`,
    };
  }

  if (existing) {
    const result = await applySubscriptionStatusInternal({
      paddleSubscriptionId: data.id,
      status,
      ...order,
    });

    if (!result.applied) {
      return {
        organizationId: result.subscription?.organizationId ?? existing.organizationId,
        action: skippedAction(result.reason),
      };
    }

    return {
      organizationId: result.subscription?.organizationId ?? existing.organizationId,
      action: `subscription-status-${status}`,
    };
  }

  logWarn("paddle.subscription_plan_missing", {
    eventType: event.event_type,
    subscriptionId: data.id,
  });
  return { organizationId, action: "skipped-no-plan" };
}

async function handlePaymentFailedEvent(
  event: PaddleWebhookEvent<PaddleTransactionData>,
): Promise<PaddleEventProcessingResult> {
  const data = event.data;
  if (!data.subscription_id) {
    return { organizationId: null, action: "skipped-no-subscription" };
  }

  const order = eventOrder(event);
  if (!order) {
    logError(
      "paddle.invalid_occurred_at",
      new Error("Unusable occurred_at — the subscription state is left untouched"),
      { eventType: event.event_type },
    );
    return { organizationId: null, action: "skipped-invalid-occurred-at" };
  }

  const result = await applySubscriptionStatusInternal({
    paddleSubscriptionId: data.subscription_id,
    status: "past_due",
    ...order,
  });

  if (!result.applied) {
    return {
      organizationId: result.subscription?.organizationId ?? null,
      action: skippedAction(result.reason),
    };
  }

  return {
    organizationId: result.subscription?.organizationId ?? null,
    action: "subscription-past_due",
  };
}

export async function processPaddleEvent(
  event: PaddleWebhookEvent,
): Promise<PaddleEventProcessingResult> {
  if (event.event_type === "transaction.payment_failed") {
    return handlePaymentFailedEvent(event as unknown as PaddleWebhookEvent<PaddleTransactionData>);
  }

  if (SUBSCRIPTION_EVENT_TYPES.has(event.event_type)) {
    return handleSubscriptionEvent(event as unknown as PaddleWebhookEvent<PaddleSubscriptionData>);
  }

  return { organizationId: null, action: "ignored" };
}
