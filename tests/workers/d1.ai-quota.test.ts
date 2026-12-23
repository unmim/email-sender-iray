import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { like } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "@/lib/db/schema";
import { PLANS_SEED, PLAN_AI_REQUESTS_PER_DAY } from "@/lib/plans-data";
import { checkRateLimitWindow, type RateLimitResult } from "@/lib/rate-limit";
import { enforceAiQuota, AiQuotaError } from "@/lib/ai/quota";
import { AI_GLOBAL_DAILY_REQUEST_LIMIT } from "@/lib/ai/config";
import { AI_PROVIDER_BUILTIN, AI_PROVIDER_GOOGLE_GEMINI } from "@/lib/db/schema/ai-settings";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  db ??= drizzle(env.DB, { schema });
  return db;
}

const WINDOW_SECONDS = 86_400;

function uniqueDailyKey(): string {
  return `test-daily:${crypto.randomUUID()}`;
}

async function fireConcurrentRequests(
  key: string,
  count: number,
  limit: number,
): Promise<RateLimitResult[]> {
  return Promise.all(
    Array.from({ length: count }, () =>
      checkRateLimitWindow(key, { limit, windowSeconds: WINDOW_SECONDS }),
    ),
  );
}

describe("AI quota counters (D1 atomicity)", () => {
  beforeEach(async () => {
    await getDb().delete(schema.rateLimits).where(like(schema.rateLimits.key, "test-daily:%"));
  });

  it("allows exactly limit requests out of limit+1 concurrent hits", async () => {
    const key = uniqueDailyKey();

    const results = await fireConcurrentRequests(key, 11, 10);

    const allowed = results.filter((r) => r.allowed);
    const blocked = results.filter((r) => !r.allowed);
    expect(allowed).toHaveLength(10);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.limit).toBe(10);
    expect(blocked[0]?.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("never reports a count beyond limit as allowed", async () => {
    const key = uniqueDailyKey();

    const results = await fireConcurrentRequests(key, 15, 5);
    const allowedResults = results.filter((r) => r.allowed);

    expect(allowedResults).toHaveLength(5);
    for (const result of allowedResults) {
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBeGreaterThanOrEqual(0);
    }
  });

  it("returns the post-increment count so quota is never granted extra", async () => {
    const key = uniqueDailyKey();

    await fireConcurrentRequests(key, 3, 10);

    const rows = (await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ? LIMIT 1")
      .bind(key)
      .all()) as unknown as { results: Array<{ count: number }> };
    expect(rows.results[0]?.count).toBe(3);
  });

  it("separates windows per key", async () => {
    const keyA = uniqueDailyKey();
    const keyB = uniqueDailyKey();

    await Promise.all([
      checkRateLimitWindow(keyA, { limit: 1, windowSeconds: WINDOW_SECONDS }),
      checkRateLimitWindow(keyA, { limit: 1, windowSeconds: WINDOW_SECONDS }),
    ]);
    const firstB = await checkRateLimitWindow(keyB, { limit: 1, windowSeconds: WINDOW_SECONDS });

    expect(firstB.allowed).toBe(true);
    const rows = (await env.DB.prepare(
      "SELECT COUNT(DISTINCT key) AS keys FROM rate_limits WHERE key LIKE 'test-daily:%'",
    ).first()) as unknown as { keys: number };
    expect(rows.keys).toBe(2);
  });

  it("restarts the window after it elapses", async () => {
    const key = uniqueDailyKey();
    const now = new Date();

    const firstWindow = await checkRateLimitWindow(
      key,
      { limit: 1, windowSeconds: 1 },
      now.getTime(),
    );
    expect(firstWindow.allowed).toBe(true);

    const elapsed = new Date(now.getTime() + 1_000);
    const nextWindow = await checkRateLimitWindow(
      key,
      { limit: 1, windowSeconds: 1 },
      elapsed.getTime(),
    );
    expect(nextWindow.allowed).toBe(true);

    await getDb().delete(schema.rateLimits).where(like(schema.rateLimits.key, "test-daily:%"));
  });
});

describe("AI quota enforcement (real D1)", () => {
  const SECONDS_PER_DAY = 86_400;
  const FREE_DAILY_AI_LIMIT = 10;

  beforeAll(async () => {
    await getDb().delete(schema.subscriptions);
    await getDb().delete(schema.plans);
  });

  beforeEach(async () => {
    await getDb().delete(schema.subscriptions);
    await getDb().delete(schema.plans);
    await getDb().delete(schema.organizations);
    await getDb().delete(schema.rateLimits).where(like(schema.rateLimits.key, "ai-%"));
    await env.DB.exec("DELETE FROM rate_limits WHERE key = 'ai-global-daily'");
  });

  /**
   * Requests are stamped 6 seconds apart so the per-organization spacing
   * window (5s) opens for each call, while every stamp stays inside the same
   * UTC day that the daily counter measures.
   */
  function requestTimes(): number[] {
    const dayStart = Math.floor(Date.now() / 1000 / SECONDS_PER_DAY) * SECONDS_PER_DAY;
    const base = (dayStart + 600) * 1000;
    return Array.from({ length: FREE_DAILY_AI_LIMIT + 2 }, (_, index) => base + index * 6000);
  }

  async function createOrg(): Promise<string> {
    const organizationId = crypto.randomUUID();
    await getDb()
      .insert(schema.organizations)
      .values({
        id: organizationId,
        name: "AI Quota Org",
        slug: `ai-quota-${organizationId.slice(0, 8)}`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    return organizationId;
  }

  it("allows exactly the Free plan's daily allowance, then reports PLAN_QUOTA_EXCEEDED", async () => {
    const organizationId = await createOrg();
    const [base = 0] = requestTimes();

    const allowed = [];
    for (let index = 0; index < FREE_DAILY_AI_LIMIT; index += 1) {
      allowed.push(
        await enforceAiQuota({
          organizationId,
          provider: AI_PROVIDER_BUILTIN,
          now: base + index * 6000,
        }),
      );
    }

    expect(allowed).toHaveLength(FREE_DAILY_AI_LIMIT);
    allowed.forEach((result, index) => {
      expect(result.limit).toBe(FREE_DAILY_AI_LIMIT);
      expect(result.remaining).toBe(FREE_DAILY_AI_LIMIT - 1 - index);
    });

    const error = await enforceAiQuota({
      organizationId,
      provider: AI_PROVIDER_BUILTIN,
      now: base + FREE_DAILY_AI_LIMIT * 6000,
    }).then(
      () => null,
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(AiQuotaError);
    expect((error as AiQuotaError).code).toBe("PLAN_QUOTA_EXCEEDED");
  });

  it("keeps each organization's daily allowance independent", async () => {
    const firstOrg = await createOrg();
    const secondOrg = await createOrg();
    const [base = 0] = requestTimes();

    for (let index = 0; index < FREE_DAILY_AI_LIMIT; index += 1) {
      await enforceAiQuota({
        organizationId: firstOrg,
        provider: AI_PROVIDER_BUILTIN,
        now: base + index * 6000,
      });
    }
    await expect(
      enforceAiQuota({
        organizationId: firstOrg,
        provider: AI_PROVIDER_BUILTIN,
        now: base + 70_000,
      }),
    ).rejects.toMatchObject({ code: "PLAN_QUOTA_EXCEEDED" });

    const other = await enforceAiQuota({
      organizationId: secondOrg,
      provider: AI_PROVIDER_BUILTIN,
      now: base,
    });
    expect(other.limit).toBe(FREE_DAILY_AI_LIMIT);
    expect(other.remaining).toBe(FREE_DAILY_AI_LIMIT - 1);
  });

  it("reports GLOBAL_LIMIT_REACHED once the shared built-in counter is exhausted", async () => {
    const organizationId = await createOrg();
    const [base = 0] = requestTimes();
    const windowStart = Math.floor(base / 1000 / SECONDS_PER_DAY);

    await getDb()
      .insert(schema.rateLimits)
      .values({
        key: "ai-global-daily",
        windowStart,
        count: AI_GLOBAL_DAILY_REQUEST_LIMIT,
        expiresAt: windowStart * SECONDS_PER_DAY + SECONDS_PER_DAY,
        updatedAt: new Date(base).toISOString(),
      });

    await expect(
      enforceAiQuota({ organizationId, provider: AI_PROVIDER_BUILTIN, now: base }),
    ).rejects.toMatchObject({ code: "GLOBAL_LIMIT_REACHED" });

    // A personal key bypasses the operator-funded counter entirely.
    const personal = await enforceAiQuota({
      organizationId,
      provider: AI_PROVIDER_GOOGLE_GEMINI,
      now: base + 6000,
    });
    expect(personal.limit).toBe(FREE_DAILY_AI_LIMIT);
  });

  it("caps the built-in provider at the global limit even when the plan allows more", async () => {
    const organizationId = await createOrg();
    const enterprise = PLANS_SEED.find((plan) => plan.slug === "enterprise");
    if (!enterprise) throw new Error("enterprise plan seed not found");
    const [plan] = await getDb()
      .insert(schema.plans)
      .values({
        id: crypto.randomUUID(),
        ...enterprise,
        createdAt: new Date().toISOString(),
      })
      .returning();
    await getDb()
      .insert(schema.subscriptions)
      .values({
        id: crypto.randomUUID(),
        organizationId,
        paddleSubscriptionId: `sub_${crypto.randomUUID()}`,
        paddleCustomerId: `ctm_${crypto.randomUUID()}`,
        planId: plan!.id,
        includedVolume: plan!.includedVolume,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    const [base = 0] = requestTimes();

    const result = await enforceAiQuota({
      organizationId,
      provider: AI_PROVIDER_BUILTIN,
      now: base,
    });

    expect(result.limit).toBe(AI_GLOBAL_DAILY_REQUEST_LIMIT);

    const personal = await enforceAiQuota({
      organizationId,
      provider: AI_PROVIDER_GOOGLE_GEMINI,
      now: base + 6000,
    });
    expect(personal.limit).toBe(PLAN_AI_REQUESTS_PER_DAY.enterprise);
  });
});
