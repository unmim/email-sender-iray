import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED } from "@/lib/plans-data";
import { assertScheduledEmailCap } from "@/lib/plan-limits";
import { assertActiveRecurringScheduleCap, assertRecurringInterval } from "@/lib/recurring-limits";
import { PlanLimitError } from "@/domain/errors";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Scheduled Limits Org",
  slug: "scheduled-limits-org",
  createdAt: now,
  updatedAt: now,
};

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

async function subscribeOrg(plan: schema.Plan, status = "active"): Promise<void> {
  await db.insert(schema.subscriptions).values({
    id: crypto.randomUUID(),
    organizationId: TEST_ORG.id,
    paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
    paddleCustomerId: `ctm_${crypto.randomUUID()}`,
    planId: plan.id,
    includedVolume: plan.includedVolume,
    status,
    createdAt: now,
    updatedAt: now,
  });
}

async function insertScheduledMessages(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await db.insert(schema.emailMessages).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      fromAddress: "sender@acme.dev",
      toAddresses: JSON.stringify(["recipient@example.com"]),
      status: "scheduled",
      scheduledAt: new Date(Date.now() + (i + 1) * 60 * 60 * 1000).toISOString(),
      isTest: false,
      attemptCount: 0,
      totalCostMicros: "0",
      metadata: "{}",
      createdAt: now,
    });
  }
}

async function insertSchedule(status: string, cronExpression = "0 9 * * *"): Promise<void> {
  await db.insert(schema.emailSchedules).values({
    id: crypto.randomUUID(),
    organizationId: TEST_ORG.id,
    name: `Schedule ${crypto.randomUUID()}`,
    cronExpression,
    timeZone: "UTC",
    fromAddress: "sender@acme.dev",
    toAddresses: JSON.stringify(["recipient@example.com"]),
    subject: "Digest",
    htmlBody: "<p>Digest</p>",
    status,
    nextRunAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    runCount: 0,
    isTest: false,
    metadata: "{}",
    createdAt: now,
    updatedAt: now,
  });
}

async function subscribeCustomPlan(features: string): Promise<void> {
  const [plan] = await db
    .insert(schema.plans)
    .values({
      id: crypto.randomUUID(),
      slug: `custom_${crypto.randomUUID()}`,
      name: "Custom",
      priceMicros: "0",
      includedVolume: 10_000,
      overagePricePerEmailMicros: "0",
      features,
      isActive: true,
      createdAt: now,
    })
    .returning();
  await subscribeOrg(plan!);
}

describe("Scheduled-email plan limits (real D1)", () => {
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
    await env.DB.exec("DELETE FROM email_schedules");
    await env.DB.exec("DELETE FROM organization_invites");
    await env.DB.exec("DELETE FROM organization_members");
    await env.DB.exec("DELETE FROM subscriptions");
    await env.DB.exec("DELETE FROM paddle_events");
    await env.DB.exec("DELETE FROM plans");
    await env.DB.exec("DELETE FROM provider_catalog");
    await env.DB.exec("DELETE FROM organizations");
    await env.DB.exec('DELETE FROM "user"');
    await db.insert(schema.organizations).values(TEST_ORG);
  });

  it("Free plan blocks the 11th pending scheduled message", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);
    await insertScheduledMessages(10);

    await expect(assertScheduledEmailCap(TEST_ORG.id)).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxPendingScheduledEmails",
    });
  });

  it("Free plan allows the 10th pending scheduled message", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);
    await insertScheduledMessages(9);

    await expect(assertScheduledEmailCap(TEST_ORG.id)).resolves.toBeUndefined();
  });

  it("Pro plan allows far more than the Free cap", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("pro")!);
    await insertScheduledMessages(10);

    await expect(assertScheduledEmailCap(TEST_ORG.id)).resolves.toBeUndefined();
  });

  it("downgrade keeps existing messages but blocks new ones over the new cap", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("pro")!);
    await insertScheduledMessages(50);

    await expect(assertScheduledEmailCap(TEST_ORG.id)).resolves.toBeUndefined();

    await env.DB.exec("DELETE FROM subscriptions");
    await subscribeOrg(plans.get("free")!);

    await expect(assertScheduledEmailCap(TEST_ORG.id)).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "maxPendingScheduledEmails",
    });

    const [pending] = await db
      .select({ id: schema.emailMessages.id })
      .from(schema.emailMessages)
      .limit(1);
    expect(pending).toBeDefined();
  });

  it("cancelled messages free a slot", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);
    await insertScheduledMessages(10);

    await expect(assertScheduledEmailCap(TEST_ORG.id)).rejects.toBeInstanceOf(PlanLimitError);

    await db
      .update(schema.emailMessages)
      .set({ status: "cancelled", completedAt: now })
      .where(eq(schema.emailMessages.organizationId, TEST_ORG.id));

    await expect(assertScheduledEmailCap(TEST_ORG.id)).resolves.toBeUndefined();
  });

  it("Free plan allows the single active recurring schedule", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);

    await expect(assertActiveRecurringScheduleCap(TEST_ORG.id)).resolves.toBeUndefined();
  });

  it("Free plan blocks a second active recurring schedule", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);
    await insertSchedule("active");

    await expect(assertActiveRecurringScheduleCap(TEST_ORG.id)).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxActiveRecurringSchedules",
    });
  });

  it("paused and completed schedules do not consume the active cap", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);
    await insertSchedule("paused");
    await insertSchedule("completed");

    await expect(assertActiveRecurringScheduleCap(TEST_ORG.id)).resolves.toBeUndefined();
  });

  it("Free plan rejects an hourly cadence (floor is one day)", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);

    await expect(assertRecurringInterval(TEST_ORG.id, "0 * * * *", "UTC")).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "minRecurringIntervalMinutes",
    });
  });

  it("Free plan accepts a daily cadence", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("free")!);

    await expect(assertRecurringInterval(TEST_ORG.id, "0 9 * * *", "UTC")).resolves.toBeUndefined();
  });

  it("Pro plan accepts a cadence at its 15-minute floor", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("pro")!);

    await expect(
      assertRecurringInterval(TEST_ORG.id, "*/15 * * * *", "UTC"),
    ).resolves.toBeUndefined();
  });

  it("fails closed when the plan has no recurring entitlements", async () => {
    await subscribeCustomPlan("{}");

    await expect(assertActiveRecurringScheduleCap(TEST_ORG.id)).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "maxActiveRecurringSchedules",
    });
    await expect(assertRecurringInterval(TEST_ORG.id, "0 9 * * *", "UTC")).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "minRecurringIntervalMinutes",
    });
  });
});

describe("Plan data migration (0011) applies cleanly", () => {
  beforeAll(async () => {
    db = getDb();
  });

  it("updates all 4 plan rows with scheduled-email keys and new prices", async () => {
    await env.DB.exec("DELETE FROM subscriptions");
    await env.DB.exec("DELETE FROM plans");

    await db.insert(schema.plans).values([
      {
        id: "plan_free",
        slug: "free",
        name: "Free",
        priceMicros: "0",
        includedVolume: 10000,
        overagePricePerEmailMicros: "0",
        features: "{}",
        isActive: true,
        createdAt: now,
      },
      {
        id: "plan_starter",
        slug: "starter",
        name: "Starter",
        priceMicros: "15000000",
        includedVolume: 50000,
        overagePricePerEmailMicros: "0",
        features: "{}",
        isActive: true,
        createdAt: now,
      },
      {
        id: "plan_pro",
        slug: "pro",
        name: "Pro",
        priceMicros: "59000000",
        includedVolume: 250000,
        overagePricePerEmailMicros: "0",
        features: "{}",
        isActive: true,
        createdAt: now,
      },
      {
        id: "plan_enterprise",
        slug: "enterprise",
        name: "Enterprise",
        priceMicros: "249000000",
        includedVolume: 10000000,
        overagePricePerEmailMicros: "0",
        features: "{}",
        isActive: true,
        createdAt: now,
      },
    ]);

    const migrationFiles = (
      import.meta as unknown as {
        glob: (pattern: string, options: Record<string, unknown>) => Record<string, string>;
      }
    ).glob("../../drizzle/0011*.sql", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;

    const migrationSql = Object.values(migrationFiles)[0];
    if (!migrationSql) {
      throw new Error("Migration 0011 not found");
    }

    const statements = migrationSql
      .split("--> statement-breakpoint")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter((s) => s.length > 0 && !s.startsWith("PRAGMA foreign_keys"));

    for (const statement of statements) {
      await env.DB.exec(statement);
    }

    const rows = await db.select().from(schema.plans).orderBy(schema.plans.slug);
    expect(rows).toHaveLength(4);

    const bySlug = new Map(rows.map((r) => [r.slug, r]));

    expect(bySlug.get("free")?.priceMicros).toBe("0");
    expect(bySlug.get("starter")?.priceMicros).toBe("19000000");
    expect(bySlug.get("pro")?.priceMicros).toBe("69000000");
    expect(bySlug.get("enterprise")?.priceMicros).toBe("249000000");

    const expected = {
      free: { pending: 10, horizon: 14, recurring: 1, interval: 1440 },
      starter: { pending: 100, horizon: 60, recurring: 5, interval: 60 },
      pro: { pending: 1000, horizon: 180, recurring: 25, interval: 15 },
      enterprise: { pending: 5000, horizon: 365, recurring: 100, interval: 5 },
    } as const;

    for (const [slug, limits] of Object.entries(expected)) {
      const features = JSON.parse(bySlug.get(slug)?.features ?? "{}") as Record<string, number>;
      expect(features.maxPendingScheduledEmails).toBe(limits.pending);
      expect(features.maxScheduleHorizonDays).toBe(limits.horizon);
      expect(features.maxActiveRecurringSchedules).toBe(limits.recurring);
      expect(features.minRecurringIntervalMinutes).toBe(limits.interval);
    }
  });
});
