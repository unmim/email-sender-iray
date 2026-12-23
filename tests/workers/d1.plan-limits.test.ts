import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED } from "@/lib/plans-data";
import {
  assertTeamMemberCap,
  assertProviderCap,
  assertRoutingRuleCap,
  getOrgPlanLimits,
  getLogRetentionCutoff,
  FREE_PLAN_LIMITS,
} from "@/lib/plan-limits";
import { PlanLimitError } from "@/domain/errors";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Plan Limits Org",
  slug: "plan-limits-org",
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

async function insertUser(index: number): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({
    id,
    name: `Member ${index}`,
    email: `member${index}-${id}@example.com`,
    emailVerified: true,
    role: "user",
    banned: false,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

async function insertMembers(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const userId = await insertUser(i);
    await db.insert(schema.organizationMembers).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      userId,
      role: "member",
      createdAt: now,
    });
  }
}

async function insertPendingInvite(email: string, expiresAt: string): Promise<void> {
  await db.insert(schema.organizationInvites).values({
    id: crypto.randomUUID(),
    organizationId: TEST_ORG.id,
    email,
    role: "member",
    tokenHash: crypto.randomUUID(),
    expiresAt,
    createdAt: now,
  });
}

async function insertProviders(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const [catalogEntry] = await db
      .insert(schema.providerCatalog)
      .values({
        id: crypto.randomUUID(),
        slug: `provider-${i}-${crypto.randomUUID().slice(0, 8)}`,
        displayName: `Provider ${i}`,
        baseCostPerEmailMicros: "400",
        capabilities: "{}",
        isActive: true,
        createdAt: now,
      })
      .returning();
    await db.insert(schema.emailProviders).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      providerId: catalogEntry!.id,
      displayName: `Connection ${i}`,
      encryptedCredentials: "encrypted-test",
      isEnabled: true,
      priority: 100,
      costOverrideMicros: null,
      createdAt: now,
      updatedAt: now,
    });
  }
}

async function insertRoutingRules(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await db.insert(schema.routingRules).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      name: `Rule ${i}`,
      matchType: "all",
      providerOrder: "[]",
      priority: 100,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  }
}

async function expectLimitError(fn: () => Promise<void>): Promise<PlanLimitError> {
  try {
    await fn();
    expect.unreachable("Expected PlanLimitError");
  } catch (error) {
    expect(error).toBeInstanceOf(PlanLimitError);
    return error as PlanLimitError;
  }
}

describe("Plan-limit enforcement (real D1)", () => {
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
    await db.insert(schema.organizations).values(TEST_ORG);
  });

  it("defaults to Free-tier limits without a subscription", async () => {
    const limits = await getOrgPlanLimits(TEST_ORG.id);
    expect(limits).toEqual(FREE_PLAN_LIMITS);
  });

  it("uses the subscribed plan's limits while active", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("starter")!);

    const limits = await getOrgPlanLimits(TEST_ORG.id);
    expect(limits.maxTeamMembers).toBe(5);
    expect(limits.maxConnectedProviders).toBe(8);
    expect(limits.maxRoutingRules).toBe(-1);
    expect(limits.logRetentionDays).toBe(45);
  });

  it("keeps plan limits while past_due but drops them when canceled", async () => {
    const plans = await seedPlans();

    await subscribeOrg(plans.get("pro")!, "past_due");
    const pastDue = await getOrgPlanLimits(TEST_ORG.id);
    expect(pastDue.maxTeamMembers).toBe(20);

    const [row] = await db
      .select({ id: schema.subscriptions.id })
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.organizationId, TEST_ORG.id))
      .limit(1);
    await db
      .update(schema.subscriptions)
      .set({ status: "canceled" })
      .where(eq(schema.subscriptions.id, row!.id));

    const canceled = await getOrgPlanLimits(TEST_ORG.id);
    expect(canceled).toEqual(FREE_PLAN_LIMITS);
  });

  it("blocks a Free org from inviting beyond 2 team members", async () => {
    await seedPlans();

    await insertMembers(1);
    await assertTeamMemberCap(TEST_ORG.id);

    await insertMembers(1);
    const error = await expectLimitError(() => assertTeamMemberCap(TEST_ORG.id));
    expect(error.limitKey).toBe("maxTeamMembers");
    expect(error.statusCode).toBe(402);
  });

  it("counts pending invites as occupied team seats", async () => {
    await seedPlans();

    await insertMembers(1);
    await insertPendingInvite(
      "pending@example.com",
      new Date(Date.now() + 7 * MILLISECONDS_PER_DAY).toISOString(),
    );
    await expectLimitError(() => assertTeamMemberCap(TEST_ORG.id));
  });

  it("ignores expired invites when counting team seats", async () => {
    await seedPlans();

    await insertMembers(1);
    await insertPendingInvite(
      "expired@example.com",
      new Date(Date.now() - MILLISECONDS_PER_DAY).toISOString(),
    );
    await assertTeamMemberCap(TEST_ORG.id);
  });

  it("allows a Pro org up to 20 team members", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("pro")!);

    await insertMembers(20);
    await expectLimitError(() => assertTeamMemberCap(TEST_ORG.id));
  });

  it("allows unlimited team members on Enterprise", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("enterprise")!);

    await insertMembers(25);
    await assertTeamMemberCap(TEST_ORG.id);
  });

  it("blocks a Free org from connecting a 4th provider", async () => {
    await seedPlans();

    await insertProviders(2);
    await assertProviderCap(TEST_ORG.id);

    await insertProviders(1);
    const error = await expectLimitError(() => assertProviderCap(TEST_ORG.id));
    expect(error.limitKey).toBe("maxConnectedProviders");
  });

  it("allows unlimited providers on Enterprise", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("enterprise")!);

    await insertProviders(10);
    await assertProviderCap(TEST_ORG.id);
  });

  it("blocks a Free org from creating a 4th routing rule", async () => {
    await seedPlans();

    await insertRoutingRules(2);
    await assertRoutingRuleCap(TEST_ORG.id);

    await insertRoutingRules(1);
    const error = await expectLimitError(() => assertRoutingRuleCap(TEST_ORG.id));
    expect(error.limitKey).toBe("maxRoutingRules");
  });

  it("allows unlimited routing rules on Starter and above", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("starter")!);

    await insertRoutingRules(10);
    await assertRoutingRuleCap(TEST_ORG.id);
  });

  it("enforces a 14-day log retention cutoff on Free", async () => {
    await seedPlans();

    const cutoff = await getLogRetentionCutoff(TEST_ORG.id);
    expect(cutoff).not.toBeNull();

    const expectedAge = 14 * MILLISECONDS_PER_DAY;
    const actualAge = Date.now() - new Date(cutoff!).getTime();
    expect(Math.abs(actualAge - expectedAge)).toBeLessThan(5000);
  });

  it("enforces a 90-day log retention cutoff on Pro", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("pro")!);

    const cutoff = await getLogRetentionCutoff(TEST_ORG.id);
    const expectedAge = 90 * MILLISECONDS_PER_DAY;
    const actualAge = Date.now() - new Date(cutoff!).getTime();
    expect(Math.abs(actualAge - expectedAge)).toBeLessThan(5000);
  });

  it("returns no retention cutoff on Enterprise (unlimited)", async () => {
    const plans = await seedPlans();
    await subscribeOrg(plans.get("enterprise")!);

    const cutoff = await getLogRetentionCutoff(TEST_ORG.id);
    expect(cutoff).toBeNull();
  });
});
