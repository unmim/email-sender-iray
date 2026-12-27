import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED } from "@/lib/plans-data";
import { purgeExpiredMessages } from "@/lib/billing/retention-purge";
import { checkRateLimitWindow } from "@/lib/rate-limit";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();
const isoDaysAgo = (days: number): string =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

async function seedPlans(): Promise<Map<string, schema.Plan>> {
  const plans = new Map<string, schema.Plan>();
  for (const plan of PLANS_SEED) {
    const [row] = await db
      .insert(schema.plans)
      .values({ id: crypto.randomUUID(), ...plan, createdAt: now })
      .returning();
    plans.set(row!.slug, row!);
  }
  return plans;
}

describe("Retention purge (real D1)", () => {
  beforeAll(() => {
    db = getDb();
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM rate_limits");
    await env.DB.exec("DELETE FROM audit_logs");
    await env.DB.exec("DELETE FROM suppressions");
    await env.DB.exec("DELETE FROM send_attempts");
    await env.DB.exec("DELETE FROM provider_events");
    await env.DB.exec("DELETE FROM email_messages");
    await env.DB.exec("DELETE FROM provider_health");
    await env.DB.exec("DELETE FROM email_providers");
    await env.DB.exec("DELETE FROM routing_rules");
    await env.DB.exec("DELETE FROM webhook_deliveries");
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
  });

  it("deletes expired Free-tier messages with their events and keeps fresh ones", async () => {
    const [org] = await db
      .insert(schema.organizations)
      .values({
        id: crypto.randomUUID(),
        name: "Purge Org",
        slug: `purge-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const [oldMessage] = await db
      .insert(schema.emailMessages)
      .values({
        id: crypto.randomUUID(),
        organizationId: org!.id,
        fromAddress: "sender@purge.test",
        toAddresses: JSON.stringify(["old@purge.test"]),
        subject: "Old",
        status: "delivered",
        metadata: "{}",
        createdAt: isoDaysAgo(30),
        completedAt: isoDaysAgo(30),
      })
      .returning();

    const [oldAttempt] = await db
      .insert(schema.sendAttempts)
      .values({
        id: crypto.randomUUID(),
        emailMessageId: oldMessage!.id,
        attemptNumber: 1,
        status: "success",
        createdAt: isoDaysAgo(30),
      })
      .returning();

    await db.insert(schema.providerEvents).values({
      id: crypto.randomUUID(),
      emailMessageId: oldMessage!.id,
      sendAttemptId: oldAttempt!.id,
      eventType: "delivered",
      occurredAt: isoDaysAgo(30),
      createdAt: isoDaysAgo(30),
    });

    const [freshMessage] = await db
      .insert(schema.emailMessages)
      .values({
        id: crypto.randomUUID(),
        organizationId: org!.id,
        fromAddress: "sender@purge.test",
        toAddresses: JSON.stringify(["fresh@purge.test"]),
        subject: "Fresh",
        status: "delivered",
        metadata: "{}",
        createdAt: isoDaysAgo(2),
        completedAt: isoDaysAgo(2),
      })
      .returning();

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.messagesDeleted).toBe(1);

    const [deletedCheck] = await db
      .select({ id: schema.emailMessages.id })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, oldMessage!.id));
    expect(deletedCheck).toBeUndefined();

    const events = await db
      .select({ id: schema.providerEvents.id })
      .from(schema.providerEvents)
      .where(eq(schema.providerEvents.emailMessageId, oldMessage!.id));
    expect(events).toHaveLength(0);

    const attempts = await db
      .select({ id: schema.sendAttempts.id })
      .from(schema.sendAttempts)
      .where(eq(schema.sendAttempts.emailMessageId, oldMessage!.id));
    expect(attempts).toHaveLength(0);

    const [kept] = await db
      .select({ id: schema.emailMessages.id })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, freshMessage!.id));
    expect(kept).toBeDefined();
  });

  it("keeps expired messages for organizations with unlimited retention", async () => {
    const plans = await seedPlans();
    const enterprise = plans.get("enterprise")!;
    const [org] = await db
      .insert(schema.organizations)
      .values({
        id: crypto.randomUUID(),
        name: "Unlimited Org",
        slug: `unlimited-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await db.insert(schema.subscriptions).values({
      id: crypto.randomUUID(),
      organizationId: org!.id,
      paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
      paddleCustomerId: `ctm_${crypto.randomUUID()}`,
      planId: enterprise.id,
      includedVolume: enterprise.includedVolume,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(schema.emailMessages).values({
      id: crypto.randomUUID(),
      organizationId: org!.id,
      fromAddress: "sender@unlimited.test",
      toAddresses: JSON.stringify(["old@unlimited.test"]),
      subject: "Old but unlimited",
      status: "delivered",
      metadata: "{}",
      createdAt: isoDaysAgo(400),
      completedAt: isoDaysAgo(400),
    });

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.messagesDeleted).toBe(0);
    expect(summary.orgsExamined).toBe(1);
  });

  it("cleans stale rate-limit windows", async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const staleWindow = Math.floor(nowSeconds / 60) - 120;
    const freshWindow = Math.floor(nowSeconds / 60);
    await db.insert(schema.rateLimits).values([
      {
        key: "k_old",
        windowStart: staleWindow,
        count: 5,
        expiresAt: staleWindow * 60 + 60,
        updatedAt: now,
      },
      {
        key: "k_new",
        windowStart: freshWindow,
        count: 1,
        expiresAt: freshWindow * 60 + 60,
        updatedAt: now,
      },
    ]);

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.rateLimitWindowsDeleted).toBe(1);
    const [kept] = await db
      .select()
      .from(schema.rateLimits)
      .where(eq(schema.rateLimits.key, "k_new"));
    expect(kept).toBeDefined();
  });

  it("keeps an active 24-hour AI window whose expiry is far outside a 60-second scale", async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const dailyWindow = Math.floor(nowSeconds / 86_400);
    const [spacingRow] = await db
      .insert(schema.rateLimits)
      .values({
        key: "ai-interval:org_active",
        windowStart: Math.floor(nowSeconds / 5),
        count: 1,
        expiresAt: Math.floor(nowSeconds / 5) * 5 + 5,
        updatedAt: now,
      })
      .returning();
    const [dailyRow] = await db
      .insert(schema.rateLimits)
      .values({
        key: "ai-daily:org_active",
        windowStart: dailyWindow,
        count: 4,
        expiresAt: dailyWindow * 86_400 + 86_400,
        updatedAt: now,
      })
      .returning();
    const [globalRow] = await db
      .insert(schema.rateLimits)
      .values({
        key: "ai-global-daily",
        windowStart: dailyWindow,
        count: 9,
        expiresAt: dailyWindow * 86_400 + 86_400,
        updatedAt: now,
      })
      .returning();

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.rateLimitWindowsDeleted).toBe(0);
    const kept = await db.select({ key: schema.rateLimits.key }).from(schema.rateLimits);
    expect(kept.map((row) => row.key).sort()).toEqual([
      "ai-daily:org_active",
      "ai-global-daily",
      "ai-interval:org_active",
    ]);
    expect(spacingRow).toBeDefined();
    expect(dailyRow).toBeDefined();
    expect(globalRow).toBeDefined();
  });

  it("purges an expired 5-second spacing row that the minute-scale sweep missed", async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const [staleSpacing] = await db
      .insert(schema.rateLimits)
      .values({
        key: "ai-interval:org_gone",
        windowStart: Math.floor(nowSeconds / 5) - 10_000,
        count: 1,
        expiresAt: (Math.floor(nowSeconds / 5) - 10_000) * 5 + 5,
        updatedAt: now,
      })
      .returning();

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.rateLimitWindowsDeleted).toBe(1);
    const rows = await db.select().from(schema.rateLimits);
    expect(rows).toHaveLength(0);
    expect(staleSpacing).toBeDefined();
  });

  it("keeps an active window written by the runtime path across the monthly purge", async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);

    await checkRateLimitWindow(
      "ai-daily:org_runtime",
      { limit: 10, windowSeconds: 86_400 },
      nowSeconds * 1000,
    );

    const [written] = await db
      .select({ expiresAt: schema.rateLimits.expiresAt, count: schema.rateLimits.count })
      .from(schema.rateLimits)
      .where(eq(schema.rateLimits.key, "ai-daily:org_runtime"));
    expect(written?.count).toBe(1);
    expect(written?.expiresAt).toBeGreaterThan(nowSeconds);

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.rateLimitWindowsDeleted).toBe(0);
    const rows = await db.select().from(schema.rateLimits);
    expect(rows).toHaveLength(1);
  });

  it("deletes a long-expired window written by the runtime path", async () => {
    const nowMs = Date.now();

    await checkRateLimitWindow(
      "ai-interval:org_spacing",
      { limit: 1, windowSeconds: 5 },
      nowMs - 48 * 60 * 60 * 1000,
    );

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.rateLimitWindowsDeleted).toBe(1);
    const rows = await db.select().from(schema.rateLimits);
    expect(rows).toHaveLength(0);
  });

  it("purges delivery attempts past retention for orgs that only hold delivery rows", async () => {
    const [org] = await db
      .insert(schema.organizations)
      .values({
        id: crypto.randomUUID(),
        name: "Delivery Purge Org",
        slug: `delivery-purge-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const [endpoint] = await db
      .insert(schema.webhookEndpoints)
      .values({
        id: crypto.randomUUID(),
        organizationId: org!.id,
        url: "https://hooks.example.com/esiray",
        secret: "legacy-secret",
        subscribedEvents: "[]",
      })
      .returning();

    const [oldDelivery] = await db
      .insert(schema.webhookDeliveries)
      .values({
        id: crypto.randomUUID(),
        organizationId: org!.id,
        endpointId: endpoint!.id,
        eventId: "evt_old",
        eventType: "delivered",
        attempt: 1,
        outcome: "delivered",
        statusCode: 200,
        createdAt: isoDaysAgo(30),
      })
      .returning();

    const [freshDelivery] = await db
      .insert(schema.webhookDeliveries)
      .values({
        id: crypto.randomUUID(),
        organizationId: org!.id,
        endpointId: endpoint!.id,
        eventId: "evt_fresh",
        eventType: "delivered",
        attempt: 1,
        outcome: "delivered",
        statusCode: 200,
        createdAt: isoDaysAgo(1),
      })
      .returning();

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.orgsExamined).toBe(1);
    expect(summary.deliveriesDeleted).toBe(1);
    const kept = await db
      .select({ id: schema.webhookDeliveries.id })
      .from(schema.webhookDeliveries);
    expect(kept.map((row) => row.id)).toEqual([freshDelivery!.id]);
    expect(kept.map((row) => row.id)).not.toContain(oldDelivery!.id);
  });

  it("keeps delivery attempts for organizations with unlimited retention", async () => {
    const plans = await seedPlans();
    const enterprise = plans.get("enterprise")!;
    const [org] = await db
      .insert(schema.organizations)
      .values({
        id: crypto.randomUUID(),
        name: "Unlimited Delivery Org",
        slug: `unlimited-delivery-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await db.insert(schema.subscriptions).values({
      id: crypto.randomUUID(),
      organizationId: org!.id,
      paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
      paddleCustomerId: `ctm_${crypto.randomUUID()}`,
      planId: enterprise.id,
      includedVolume: enterprise.includedVolume,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const [endpoint] = await db
      .insert(schema.webhookEndpoints)
      .values({
        id: crypto.randomUUID(),
        organizationId: org!.id,
        url: "https://hooks.example.com/esiray",
        secret: "legacy-secret",
        subscribedEvents: "[]",
      })
      .returning();
    await db.insert(schema.webhookDeliveries).values({
      id: crypto.randomUUID(),
      organizationId: org!.id,
      endpointId: endpoint!.id,
      eventId: "evt_forever",
      eventType: "delivered",
      attempt: 1,
      outcome: "delivered",
      statusCode: 200,
      createdAt: isoDaysAgo(400),
    });

    const summary = await purgeExpiredMessages(getDb());

    expect(summary.orgsExamined).toBe(1);
    expect(summary.deliveriesDeleted).toBe(0);
    const kept = await db
      .select({ id: schema.webhookDeliveries.id })
      .from(schema.webhookDeliveries);
    expect(kept).toHaveLength(1);
  });

  it("deletes nothing when no org holds expired messages", async () => {
    const summary = await purgeExpiredMessages(getDb());

    expect(summary).toEqual({
      orgsExamined: 0,
      messagesDeleted: 0,
      deliveriesDeleted: 0,
      rateLimitWindowsDeleted: 0,
    });
  });
});
