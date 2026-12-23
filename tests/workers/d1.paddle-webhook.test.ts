import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED } from "@/lib/plans-data";
import {
  recordPaddleEventInternal,
  markPaddleEventInternal,
  applySubscriptionEventInternal,
} from "@/lib/services/paddle";
import { processPaddleEvent } from "@/lib/paddle/events";
import { getOrgPlanLimits, FREE_PLAN_LIMITS } from "@/lib/plan-limits";
import { signCheckoutToken } from "@/lib/billing/checkout-token";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Paddle Test Org",
  slug: "paddle-test-org",
  createdAt: now,
  updatedAt: now,
};

interface PlanFixture {
  id: string;
  slug: string;
  includedVolume: number;
}

async function seedPlans(): Promise<Map<string, PlanFixture>> {
  const plans = new Map<string, PlanFixture>();
  for (const plan of PLANS_SEED) {
    const [row] = await db
      .insert(schema.plans)
      .values({ id: crypto.randomUUID(), ...plan, createdAt: now })
      .returning();
    plans.set(row!.slug, {
      id: row!.id,
      slug: row!.slug,
      includedVolume: row!.includedVolume,
    });
  }
  return plans;
}

async function seedActiveSubscription(
  plan: PlanFixture,
  paddleSubscriptionId: string,
): Promise<void> {
  await db.insert(schema.subscriptions).values({
    id: crypto.randomUUID(),
    organizationId: TEST_ORG.id,
    paddleSubscriptionId,
    paddleCustomerId: "ctm_test_customer",
    planId: plan.id,
    includedVolume: plan.includedVolume,
    status: "active",
    currentPeriodStart: "2026-08-01T00:00:00.000Z",
    currentPeriodEnd: "2026-08-31T23:59:59.999Z",
    createdAt: now,
    updatedAt: now,
  });
}

function subscriptionEvent(
  eventType: string,
  data: Record<string, unknown>,
): { event_id: string; event_type: string; occurred_at: string; data: Record<string, unknown> } {
  return {
    event_id: `evt_${crypto.randomUUID()}`,
    event_type: eventType,
    occurred_at: "2026-08-15T12:00:00.000Z",
    data,
  };
}

describe("Paddle webhook idempotency + event processing (real D1)", () => {
  beforeAll(async () => {
    db = getDb();
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM audit_logs");
    await env.DB.exec("DELETE FROM suppressions");
    await env.DB.exec("DELETE FROM send_attempts");
    await env.DB.exec("DELETE FROM provider_events");
    await env.DB.exec("DELETE FROM email_messages");
    await env.DB.exec("DELETE FROM provider_health");
    await env.DB.exec("DELETE FROM email_providers");
    await env.DB.exec("DELETE FROM routing_rules");
    await env.DB.exec("DELETE FROM webhook_endpoints");
    await env.DB.exec("DELETE FROM usage_ledger");
    await env.DB.exec("DELETE FROM sending_domains");
    await env.DB.exec("DELETE FROM domain_provider_verifications");
    await env.DB.exec("DELETE FROM api_keys");
    await env.DB.exec("DELETE FROM organization_invites");
    await env.DB.exec("DELETE FROM organization_members");
    await env.DB.exec("DELETE FROM subscriptions");
    await env.DB.exec("DELETE FROM paddle_events");
    await env.DB.exec("DELETE FROM plans");
    await env.DB.exec("DELETE FROM provider_catalog");
    await env.DB.exec("DELETE FROM organizations");
    await env.DB.exec('DELETE FROM "user"');
    vi.unstubAllGlobals();
  });

  it("records an event once and detects duplicates (idempotency works)", async () => {
    const input = {
      paddleEventId: "evt_dup_test",
      eventType: "subscription.activated",
      occurredAt: now,
      rawPayload: "{}",
    };

    const first = await recordPaddleEventInternal(input);
    expect(first.duplicate).toBe(false);
    expect(first.event.status).toBe("received");

    const second = await recordPaddleEventInternal(input);
    expect(second.duplicate).toBe(true);
    expect(second.event.id).toBe(first.event.id);

    const rows = await db
      .select({ id: schema.paddleEvents.id })
      .from(schema.paddleEvents)
      .where(eq(schema.paddleEvents.paddleEventId, "evt_dup_test"));
    expect(rows.length).toBe(1);

    await markPaddleEventInternal(first.event.id, { status: "processed" });
    const [marked] = await db
      .select({ status: schema.paddleEvents.status, processedAt: schema.paddleEvents.processedAt })
      .from(schema.paddleEvents)
      .where(eq(schema.paddleEvents.id, first.event.id));
    expect(marked!.status).toBe("processed");
    expect(marked!.processedAt).not.toBeNull();

    await markPaddleEventInternal(first.event.id, {
      status: "failed",
      processingError: "boom",
    });
    const [failed] = await db
      .select({
        status: schema.paddleEvents.status,
        processingError: schema.paddleEvents.processingError,
      })
      .from(schema.paddleEvents)
      .where(eq(schema.paddleEvents.id, first.event.id));
    expect(failed!.status).toBe("failed");
    expect(failed!.processingError).toBe("boom");
  });

  it("creates a local subscription from a sandbox subscription.activated event", async () => {
    await db.insert(schema.organizations).values(TEST_ORG);
    const plans = await seedPlans();
    const token = await signCheckoutToken({
      organizationId: TEST_ORG.id,
      planSlug: "starter",
    });

    const event = subscriptionEvent("subscription.activated", {
      id: "sub_new_001",
      status: "active",
      customer_id: "ctm_new_001",
      current_billing_period: {
        starts_at: "2026-08-01T00:00:00.000Z",
        ends_at: "2026-08-31T23:59:59.999Z",
      },
      custom_data: { t: token },
    });

    const result = await processPaddleEvent(event);

    expect(result.organizationId).toBe(TEST_ORG.id);
    expect(result.action).toBe("subscription-active");

    const [subscription] = await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_new_001"));
    expect(subscription).toBeDefined();
    expect(subscription!.organizationId).toBe(TEST_ORG.id);
    expect(subscription!.planId).toBe(plans.get("starter")!.id);
    expect(subscription!.includedVolume).toBe(50000);
    expect(subscription!.status).toBe("active");
    expect(subscription!.currentPeriodStart).toBe("2026-08-01T00:00:00.000Z");

    const limits = await getOrgPlanLimits(TEST_ORG.id);
    expect(limits.maxTeamMembers).toBe(5);
  });

  it("applies a plan upgrade via subscription.updated", async () => {
    await db.insert(schema.organizations).values(TEST_ORG);
    const plans = await seedPlans();
    await seedActiveSubscription(plans.get("starter")!, "sub_upgrade_001");
    const token = await signCheckoutToken({
      organizationId: TEST_ORG.id,
      planSlug: "pro",
    });

    const event = subscriptionEvent("subscription.updated", {
      id: "sub_upgrade_001",
      status: "active",
      customer_id: "ctm_test_customer",
      custom_data: { t: token },
    });

    await processPaddleEvent(event);

    const [subscription] = await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_upgrade_001"));
    expect(subscription!.planId).toBe(plans.get("pro")!.id);
    expect(subscription!.includedVolume).toBe(250000);

    const limits = await getOrgPlanLimits(TEST_ORG.id);
    expect(limits.maxTeamMembers).toBe(20);
    expect(limits.advancedRouting).toBe(true);
  });

  it("downgrades an org to Free limits on subscription.canceled", async () => {
    await db.insert(schema.organizations).values(TEST_ORG);
    const plans = await seedPlans();
    await seedActiveSubscription(plans.get("starter")!, "sub_cancel_001");

    const before = await getOrgPlanLimits(TEST_ORG.id);
    expect(before.maxTeamMembers).toBe(5);

    const event = subscriptionEvent("subscription.canceled", {
      id: "sub_cancel_001",
      status: "canceled",
      customer_id: "ctm_test_customer",
    });

    const result = await processPaddleEvent(event);
    expect(result.action).toBe("subscription-status-canceled");

    const [subscription] = await db
      .select({ status: schema.subscriptions.status })
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_cancel_001"));
    expect(subscription!.status).toBe("canceled");

    const limits = await getOrgPlanLimits(TEST_ORG.id);
    expect(limits).toEqual(FREE_PLAN_LIMITS);
  });

  it("marks a subscription past_due on transaction.payment_failed but keeps entitlement", async () => {
    await db.insert(schema.organizations).values(TEST_ORG);
    const plans = await seedPlans();
    await seedActiveSubscription(plans.get("starter")!, "sub_dunning_001");

    const event = subscriptionEvent("transaction.payment_failed", {
      id: "txn_failed_001",
      subscription_id: "sub_dunning_001",
      status: "payment_failed",
    });

    const result = await processPaddleEvent(event);
    expect(result.organizationId).toBe(TEST_ORG.id);

    const [subscription] = await db
      .select({ status: schema.subscriptions.status })
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_dunning_001"));
    expect(subscription!.status).toBe("past_due");

    const limits = await getOrgPlanLimits(TEST_ORG.id);
    expect(limits.maxTeamMembers).toBe(5);
  });

  it("skips events for unknown organizations without creating rows", async () => {
    await db.insert(schema.organizations).values(TEST_ORG);
    await seedPlans();
    const token = await signCheckoutToken({
      organizationId: "org_does_not_exist",
      planSlug: "starter",
    });

    const event = subscriptionEvent("subscription.activated", {
      id: "sub_unknown_org",
      status: "active",
      customer_id: "ctm_unknown",
      custom_data: { t: token },
    });

    const result = await processPaddleEvent(event);
    expect(result.organizationId).toBeNull();
    expect(result.action).toBe("skipped-no-organization");

    const rows = await db.select({ id: schema.subscriptions.id }).from(schema.subscriptions);
    expect(rows.length).toBe(0);
  });

  it("rejects a subscription event with spoofed raw custom_data and no token", async () => {
    await db.insert(schema.organizations).values(TEST_ORG);
    await seedPlans();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const event = subscriptionEvent("subscription.activated", {
      id: "sub_spoofed",
      status: "active",
      customer_id: "ctm_attacker",
      custom_data: {
        organizationId: TEST_ORG.id,
        planSlug: "enterprise",
      },
    });

    const result = await processPaddleEvent(event);
    expect(result.organizationId).toBeNull();
    expect(result.action).toBe("skipped-no-organization");

    const rows = await db.select({ id: schema.subscriptions.id }).from(schema.subscriptions);
    expect(rows.length).toBe(0);

    warn.mockRestore();
  });

  it("keeps entitlement active while a cancel is only scheduled for period end", async () => {
    await db.insert(schema.organizations).values(TEST_ORG);
    const plans = await seedPlans();
    await seedActiveSubscription(plans.get("starter")!, "sub_sched_cancel");
    const token = await signCheckoutToken({
      organizationId: TEST_ORG.id,
      planSlug: "starter",
    });

    const event = subscriptionEvent("subscription.updated", {
      id: "sub_sched_cancel",
      status: "active",
      customer_id: "ctm_test_customer",
      scheduled_change: {
        action: "cancel",
        effective_at: "2026-08-31T23:59:59.999Z",
      },
      custom_data: { t: token },
    });

    const result = await processPaddleEvent(event);
    expect(result.action).toBe("subscription-active");

    const [subscription] = await db
      .select({ status: schema.subscriptions.status })
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_sched_cancel"));
    expect(subscription!.status).toBe("active");

    const limits = await getOrgPlanLimits(TEST_ORG.id);
    expect(limits.maxTeamMembers).toBe(5);
  });

  it("ignores event types that are not subscription-related", async () => {
    const result = await processPaddleEvent(
      subscriptionEvent("customer.created", { id: "ctm_123" }),
    );
    expect(result.action).toBe("ignored");
  });

  describe("out-of-order delivery", () => {
    it("never lets an older event overwrite a newer subscription state", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_order_001");
      const proToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "pro",
      });
      const starterToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "starter",
      });

      const newer = await processPaddleEvent({
        event_id: "evt_order_newer",
        event_type: "subscription.updated",
        occurred_at: "2026-08-15T12:00:00.000Z",
        data: {
          id: "sub_order_001",
          status: "active",
          customer_id: "ctm_test_customer",
          custom_data: { t: proToken },
        },
      });
      expect(newer.action).toBe("subscription-active");

      const older = await processPaddleEvent({
        event_id: "evt_order_older",
        event_type: "subscription.updated",
        occurred_at: "2026-08-15T11:00:00.000Z",
        data: {
          id: "sub_order_001",
          status: "active",
          customer_id: "ctm_test_customer",
          custom_data: { t: starterToken },
        },
      });
      expect(older.action).toBe("skipped-out-of-order");

      const [subscription] = await db
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_order_001"));
      expect(subscription!.planId).toBe(plans.get("pro")!.id);
      expect(subscription!.includedVolume).toBe(250000);
      expect(subscription!.paddleEventId).toBe("evt_order_newer");
    });

    it("does not apply the same event twice", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_repeat_001");
      const proToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "pro",
      });

      const event = {
        event_id: "evt_repeat_001",
        event_type: "subscription.updated",
        occurred_at: "2026-08-15T12:00:00.000Z",
        data: {
          id: "sub_repeat_001",
          status: "active",
          customer_id: "ctm_test_customer",
          custom_data: { t: proToken },
        },
      };

      expect((await processPaddleEvent(event)).action).toBe("subscription-active");
      expect((await processPaddleEvent(event)).action).toBe("skipped-out-of-order");

      const [subscription] = await db
        .select({ paddleEventId: schema.subscriptions.paddleEventId })
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_repeat_001"));
      expect(subscription!.paddleEventId).toBe("evt_repeat_001");
    });

    it("orders two events of the same timestamp by event id, both ways", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_tie_001");
      const proToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "pro",
      });
      const starterToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "starter",
      });

      function tieEvent(eventId: string, token: string) {
        return {
          event_id: eventId,
          event_type: "subscription.updated",
          occurred_at: "2026-08-15T12:00:00.000Z",
          data: {
            id: "sub_tie_001",
            status: "active",
            customer_id: "ctm_test_customer",
            custom_data: { t: token },
          },
        };
      }

      expect((await processPaddleEvent(tieEvent("evt_tie_bbb", proToken))).action).toBe(
        "subscription-active",
      );
      expect((await processPaddleEvent(tieEvent("evt_tie_aaa", starterToken))).action).toBe(
        "skipped-out-of-order",
      );

      const [subscription] = await db
        .select({ planId: schema.subscriptions.planId })
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_tie_001"));
      expect(subscription!.planId).toBe(plans.get("pro")!.id);
    });

    it("applies both events of the same timestamp when they arrive in id order", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_tie_002");
      const proToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "pro",
      });
      const starterToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "starter",
      });

      function tieEvent(eventId: string, token: string) {
        return {
          event_id: eventId,
          event_type: "subscription.updated",
          occurred_at: "2026-08-15T12:00:00.000Z",
          data: {
            id: "sub_tie_002",
            status: "active",
            customer_id: "ctm_test_customer",
            custom_data: { t: token },
          },
        };
      }

      expect((await processPaddleEvent(tieEvent("evt_tie_aaa", starterToken))).action).toBe(
        "subscription-active",
      );
      expect((await processPaddleEvent(tieEvent("evt_tie_bbb", proToken))).action).toBe(
        "subscription-active",
      );

      const [subscription] = await db
        .select({ planId: schema.subscriptions.planId })
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_tie_002"));
      expect(subscription!.planId).toBe(plans.get("pro")!.id);
    });

    it("never revives a canceled subscription with a later event", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_terminal_001");
      const proToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "pro",
      });

      const canceled = await processPaddleEvent({
        event_id: "evt_terminal_cancel",
        event_type: "subscription.canceled",
        occurred_at: "2026-08-15T12:00:00.000Z",
        data: {
          id: "sub_terminal_001",
          status: "canceled",
          customer_id: "ctm_test_customer",
        },
      });
      expect(canceled.action).toBe("subscription-status-canceled");

      const revived = await processPaddleEvent({
        event_id: "evt_terminal_revive",
        event_type: "subscription.updated",
        occurred_at: "2026-08-15T13:00:00.000Z",
        data: {
          id: "sub_terminal_001",
          status: "active",
          customer_id: "ctm_test_customer",
          custom_data: { t: proToken },
        },
      });
      expect(revived.action).toBe("skipped-terminal-status");

      const [subscription] = await db
        .select({ status: schema.subscriptions.status })
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_terminal_001"));
      expect(subscription!.status).toBe("canceled");

      const limits = await getOrgPlanLimits(TEST_ORG.id);
      expect(limits).toEqual(FREE_PLAN_LIMITS);
    });

    it("leaves the state untouched when occurred_at cannot be ordered", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_bad_time_001");
      const proToken = await signCheckoutToken({
        organizationId: TEST_ORG.id,
        planSlug: "pro",
      });
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

      const result = await processPaddleEvent({
        event_id: "evt_bad_time",
        event_type: "subscription.updated",
        occurred_at: "not-a-timestamp",
        data: {
          id: "sub_bad_time_001",
          status: "active",
          customer_id: "ctm_test_customer",
          custom_data: { t: proToken },
        },
      });

      expect(result.action).toBe("skipped-invalid-occurred-at");

      const [subscription] = await db
        .select({
          planId: schema.subscriptions.planId,
          paddleEventId: schema.subscriptions.paddleEventId,
        })
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_bad_time_001"));
      expect(subscription!.planId).toBe(plans.get("starter")!.id);
      expect(subscription!.paddleEventId).toBeNull();

      error.mockRestore();
    });

    it("converges on the newer state whichever event is stored first", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_race_001");

      function apply(input: { eventId: string; at: string; plan: PlanFixture }) {
        return applySubscriptionEventInternal({
          organizationId: TEST_ORG.id,
          paddleSubscriptionId: "sub_race_001",
          paddleCustomerId: "ctm_test_customer",
          planId: input.plan.id,
          includedVolume: input.plan.includedVolume,
          status: "active",
          paddleEventId: input.eventId,
          paddleEventOccurredAt: input.at,
          paddleEventEpochMs: Date.parse(input.at),
        });
      }

      const [older, newer] = await Promise.all([
        apply({
          eventId: "evt_race_older",
          at: "2026-08-15T11:00:00.000Z",
          plan: plans.get("starter")!,
        }),
        apply({
          eventId: "evt_race_newer",
          at: "2026-08-15T12:00:00.000Z",
          plan: plans.get("pro")!,
        }),
      ]);

      expect(newer.applied).toBe(true);
      expect(older.reason === "applied" || older.reason === "stale").toBe(true);

      const [subscription] = await db
        .select({
          planId: schema.subscriptions.planId,
          paddleEventId: schema.subscriptions.paddleEventId,
        })
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_race_001"));
      expect(subscription!.planId).toBe(plans.get("pro")!.id);
      expect(subscription!.paddleEventId).toBe("evt_race_newer");
    });

    it("applies both events when the older one is stored first", async () => {
      await db.insert(schema.organizations).values(TEST_ORG);
      const plans = await seedPlans();
      await seedActiveSubscription(plans.get("starter")!, "sub_race_002");

      const older = await applySubscriptionEventInternal({
        organizationId: TEST_ORG.id,
        paddleSubscriptionId: "sub_race_002",
        paddleCustomerId: "ctm_test_customer",
        planId: plans.get("starter")!.id,
        includedVolume: plans.get("starter")!.includedVolume,
        status: "active",
        paddleEventId: "evt_race_aaa",
        paddleEventOccurredAt: "2026-08-15T11:00:00.000Z",
        paddleEventEpochMs: Date.parse("2026-08-15T11:00:00.000Z"),
      });
      const newer = await applySubscriptionEventInternal({
        organizationId: TEST_ORG.id,
        paddleSubscriptionId: "sub_race_002",
        paddleCustomerId: "ctm_test_customer",
        planId: plans.get("pro")!.id,
        includedVolume: plans.get("pro")!.includedVolume,
        status: "active",
        paddleEventId: "evt_race_bbb",
        paddleEventOccurredAt: "2026-08-15T12:00:00.000Z",
        paddleEventEpochMs: Date.parse("2026-08-15T12:00:00.000Z"),
      });

      expect(older.applied).toBe(true);
      expect(newer.applied).toBe(true);

      const [subscription] = await db
        .select({ planId: schema.subscriptions.planId })
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.paddleSubscriptionId, "sub_race_002"));
      expect(subscription!.planId).toBe(plans.get("pro")!.id);
    });
  });
});
