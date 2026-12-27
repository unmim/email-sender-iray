import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq, isNull } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED } from "@/lib/plans-data";
import { fetchActiveGrantForOrg, grantPlan, listGrants, revokePlanGrant } from "@/lib/plan-grants";
import { resolvePlanEntitlement } from "@/lib/plan-entitlement";
import { getOrgPlanLimits, FREE_PLAN_LIMITS } from "@/lib/plan-limits";
import { isUniqueConstraintViolation } from "@/actions/_lib/errors";
import { fakePaddleApiKey } from "../helpers/fake-keys";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const ACTOR_USER_ID = "user_admin_plan_grants";

function makeOrg(name: string): schema.Organization {
  return {
    id: crypto.randomUUID(),
    name,
    slug: `grant-org-${crypto.randomUUID().slice(0, 8)}`,
    createdAt: now,
    updatedAt: now,
  };
}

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

async function seedActorUser(): Promise<void> {
  await db.insert(schema.user).values({
    id: ACTOR_USER_ID,
    name: "Plan Grant Admin",
    email: `plan-grant-admin-${crypto.randomUUID()}@example.com`,
    emailVerified: true,
    role: "admin",
    banned: false,
    createdAt: now,
    updatedAt: now,
  });
}

async function subscribeOrg(orgId: string, plan: schema.Plan, status = "active"): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(schema.subscriptions).values({
    id,
    organizationId: orgId,
    paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
    paddleCustomerId: `ctm_${crypto.randomUUID()}`,
    planId: plan.id,
    includedVolume: plan.includedVolume,
    status,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

describe("Manual plan grants (real D1)", () => {
  beforeAll(async () => {
    db = getDb();
    const mutableEnv = env as unknown as Record<string, string | undefined>;
    mutableEnv.PADDLE_API_KEY = fakePaddleApiKey("plan-grants");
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
    await env.DB.exec("DELETE FROM plan_grants");
    await env.DB.exec("DELETE FROM subscriptions");
    await env.DB.exec("DELETE FROM paddle_events");
    await env.DB.exec("DELETE FROM plans");
    await env.DB.exec("DELETE FROM provider_catalog");
    await env.DB.exec("DELETE FROM organizations");
    await env.DB.exec('DELETE FROM "user"');
    vi.unstubAllGlobals();
    await seedActorUser();
  });

  it("applies the granted plan's limits to the organization", async () => {
    await seedPlans();
    const org = makeOrg("Granted Org");
    await db.insert(schema.organizations).values(org);

    const result = await grantPlan(db, {
      organizationId: org.id,
      planSlug: "pro",
      actorUserId: ACTOR_USER_ID,
      reason: "Beta tester",
      startsAt: now,
      endsAt: null,
    });

    expect(result.grant.planId).toBe(result.plan.id);
    expect(result.grant.revokedAt).toBeNull();
    expect(result.revokedGrantIds).toEqual([]);

    const entitlement = await resolvePlanEntitlement(db, org.id);
    expect(entitlement.source).toBe("manual_grant");
    expect(entitlement.plan.slug).toBe("pro");
    expect(entitlement.includedVolume).toBe(250000);

    const limits = await getOrgPlanLimits(org.id);
    expect(limits.maxTeamMembers).toBe(20);
    expect(limits.maxConnectedProviders).toBe(-1);
  });

  it("revokes the previous grant when a new one is issued", async () => {
    await seedPlans();
    const org = makeOrg("Regranted Org");
    await db.insert(schema.organizations).values(org);

    const first = await grantPlan(db, {
      organizationId: org.id,
      planSlug: "starter",
      actorUserId: ACTOR_USER_ID,
      reason: null,
      startsAt: now,
      endsAt: null,
    });
    const second = await grantPlan(db, {
      organizationId: org.id,
      planSlug: "pro",
      actorUserId: ACTOR_USER_ID,
      reason: null,
      startsAt: now,
      endsAt: null,
    });

    expect(second.revokedGrantIds).toEqual([first.grant.id]);

    const live = await db
      .select({ id: schema.planGrants.id })
      .from(schema.planGrants)
      .where(
        and(eq(schema.planGrants.organizationId, org.id), isNull(schema.planGrants.revokedAt)),
      );
    expect(live).toHaveLength(1);
    expect(live[0]?.id).toBe(second.grant.id);

    const [revokedRow] = await db
      .select({ revokedAt: schema.planGrants.revokedAt })
      .from(schema.planGrants)
      .where(eq(schema.planGrants.id, first.grant.id))
      .limit(1);
    expect(revokedRow?.revokedAt).not.toBeNull();
  });

  it("rejects a second non-revoked grant for the same organization", async () => {
    const org = makeOrg("Double Grant Org");
    await db.insert(schema.organizations).values(org);
    const plans = await seedPlans();

    await db.insert(schema.planGrants).values({
      id: crypto.randomUUID(),
      organizationId: org.id,
      planId: plans.get("starter")!.id,
      grantedByUserId: ACTOR_USER_ID,
      startsAt: now,
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      db.insert(schema.planGrants).values({
        id: crypto.randomUUID(),
        organizationId: org.id,
        planId: plans.get("pro")!.id,
        grantedByUserId: ACTOR_USER_ID,
        startsAt: now,
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toSatisfy(isUniqueConstraintViolation);
  });

  it("ignores a grant whose end date has passed", async () => {
    const org = makeOrg("Expired Grant Org");
    await db.insert(schema.organizations).values(org);
    const plans = await seedPlans();

    await db.insert(schema.planGrants).values({
      id: crypto.randomUUID(),
      organizationId: org.id,
      planId: plans.get("pro")!.id,
      grantedByUserId: ACTOR_USER_ID,
      startsAt: "2020-01-01T00:00:00.000Z",
      endsAt: "2020-12-31T23:59:59.999Z",
      createdAt: now,
      updatedAt: now,
    });

    const active = await fetchActiveGrantForOrg(db, org.id);
    expect(active).toBeNull();

    const limits = await getOrgPlanLimits(org.id);
    expect(limits).toEqual(FREE_PLAN_LIMITS);
  });

  it("prefers an entitled subscription and resumes the grant when it lapses", async () => {
    const plans = await seedPlans();
    const org = makeOrg("Shadowed Grant Org");
    await db.insert(schema.organizations).values(org);
    await grantPlan(db, {
      organizationId: org.id,
      planSlug: "starter",
      actorUserId: ACTOR_USER_ID,
      reason: null,
      startsAt: now,
      endsAt: null,
    });
    const subscriptionId = await subscribeOrg(org.id, plans.get("pro")!);

    const subscribed = await resolvePlanEntitlement(db, org.id);
    expect(subscribed.source).toBe("subscription");
    expect(subscribed.plan.slug).toBe("pro");

    await db
      .update(schema.subscriptions)
      .set({ status: "canceled" })
      .where(eq(schema.subscriptions.id, subscriptionId));

    const afterLapse = await resolvePlanEntitlement(db, org.id);
    expect(afterLapse.source).toBe("manual_grant");
    expect(afterLapse.plan.slug).toBe("starter");
  });

  it("keeps grants isolated between organizations", async () => {
    await seedPlans();
    const granted = makeOrg("Isolated Granted");
    const other = makeOrg("Isolated Other");
    await db.insert(schema.organizations).values([granted, other]);

    await grantPlan(db, {
      organizationId: granted.id,
      planSlug: "enterprise",
      actorUserId: ACTOR_USER_ID,
      reason: null,
      startsAt: now,
      endsAt: null,
    });

    const otherEntitlement = await resolvePlanEntitlement(db, other.id);
    expect(otherEntitlement.source).toBe("free");
    expect(otherEntitlement.includedVolume).toBe(10000);
  });

  it("returns the organization to Free after the grant is revoked", async () => {
    await seedPlans();
    const org = makeOrg("Revoked Grant Org");
    await db.insert(schema.organizations).values(org);
    const granted = await grantPlan(db, {
      organizationId: org.id,
      planSlug: "pro",
      actorUserId: ACTOR_USER_ID,
      reason: null,
      startsAt: now,
      endsAt: null,
    });

    const revoked = await revokePlanGrant(db, granted.grant.id, ACTOR_USER_ID);
    expect(revoked.revokedAt).not.toBeNull();

    const entitlement = await resolvePlanEntitlement(db, org.id);
    expect(entitlement.source).toBe("free");
    expect(await getOrgPlanLimits(org.id)).toEqual(FREE_PLAN_LIMITS);
  });

  it("lists grants with their plan and organization", async () => {
    await seedPlans();
    const org = makeOrg("Listed Grant Org");
    await db.insert(schema.organizations).values(org);
    const granted = await grantPlan(db, {
      organizationId: org.id,
      planSlug: "pro",
      actorUserId: ACTOR_USER_ID,
      reason: "Beta tester #3",
      startsAt: now,
      endsAt: null,
    });

    const entries = await listGrants(db, { organizationId: org.id });

    expect(entries).toHaveLength(1);
    expect(entries[0]?.grant.id).toBe(granted.grant.id);
    expect(entries[0]?.plan.slug).toBe("pro");
    expect(entries[0]?.organization.name).toBe("Listed Grant Org");
  });
});
