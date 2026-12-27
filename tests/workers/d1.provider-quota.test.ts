import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { initEncryption, encrypt } from "@/lib/encryption";
import { processMessage } from "@/lib/send-engine";
import { fakeResendApiKey } from "../helpers/fake-keys";
import {
  buildProviderQuotaWindows,
  getProviderQuotaUsage,
  releaseProviderQuota,
  reserveProviderQuota,
} from "@/lib/provider-quota";

const TEST_KEY = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

const DAY_SECONDS = 86_400;

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

const TEST_ORG = {
  id: crypto.randomUUID(),
  name: "Provider Quota Org",
  slug: "provider-quota-org",
  createdAt: now,
  updatedAt: now,
};

const RESEND_CATALOG = {
  id: "00000000-0000-0000-0000-0000000000aa",
  slug: "resend",
  displayName: "Resend",
  baseCostPerEmailMicros: "400",
  capabilities: JSON.stringify({}),
  isActive: true,
  createdAt: now,
};

const FIRST_PROVIDER_ID = "ep-0000-0000-0000-0000000000q1";
const SECOND_PROVIDER_ID = "ep-0000-0000-0000-0000000000q2";

function quotaWindows(
  providerId: string,
  options: { day?: number | null; month?: number | null } = {},
) {
  return buildProviderQuotaWindows({
    organizationId: TEST_ORG.id,
    providerId,
    dailyLimit: options.day ?? null,
    monthlyLimit: options.month ?? null,
    now: Date.now(),
  });
}

async function readCounter(providerId: string, window: "day" | "month"): Promise<number> {
  const windows = quotaWindows(providerId, { day: 1, month: 1 });
  const target = window === "day" ? windows.day : windows.month;
  const [row] = await db
    .select()
    .from(schema.rateLimits)
    .where(eq(schema.rateLimits.key, target!.key))
    .limit(1);
  return row?.count ?? 0;
}

describe("Per-connection send quotas (real D1)", () => {
  beforeAll(async () => {
    db = getDb();
    initEncryption({ MASTER_ENCRYPTION_KEY: TEST_KEY });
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
    await env.DB.exec("DELETE FROM usage_ledger");
    await env.DB.exec("DELETE FROM rate_limits");
    await env.DB.exec("DELETE FROM sending_domains");
    await env.DB.exec("DELETE FROM organization_members");
    await env.DB.exec("DELETE FROM subscriptions");
    await env.DB.exec("DELETE FROM plans");
    await env.DB.exec("DELETE FROM provider_catalog");
    await env.DB.exec("DELETE FROM organizations");
    vi.unstubAllGlobals();
  });

  async function setupOrg(): Promise<void> {
    await db.insert(schema.organizations).values(TEST_ORG);
    await db.insert(schema.providerCatalog).values(RESEND_CATALOG);
    await db.insert(schema.sendingDomains).values({
      id: crypto.randomUUID(),
      organizationId: TEST_ORG.id,
      domain: "resend.dev",
      createdAt: now,
    });
  }

  async function addResendConnection(options: {
    id: string;
    displayName: string;
    priority: number;
    dailyLimit?: number | null;
    monthlyLimit?: number | null;
  }): Promise<void> {
    const encryptedCreds = await encrypt(JSON.stringify({ api_key: fakeResendApiKey("quota") }));
    await db.insert(schema.emailProviders).values({
      id: options.id,
      organizationId: TEST_ORG.id,
      providerId: RESEND_CATALOG.id,
      displayName: options.displayName,
      encryptedCredentials: encryptedCreds,
      isEnabled: true,
      priority: options.priority,
      costOverrideMicros: null,
      dailyLimit: options.dailyLimit ?? null,
      monthlyLimit: options.monthlyLimit ?? null,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(schema.providerHealth).values({
      emailProviderId: options.id,
      status: "healthy",
      consecutiveFailures: 0,
      updatedAt: now,
    });
  }

  async function createQueuedMessage(subject = "Quota Test"): Promise<string> {
    const [message] = await db
      .insert(schema.emailMessages)
      .values({
        organizationId: TEST_ORG.id,
        fromAddress: "onboarding@resend.dev",
        toAddresses: JSON.stringify(["delivered@resend.dev"]),
        subject,
        htmlBody: "<h1>Hello</h1>",
        status: "queued",
        metadata: "{}",
      })
      .returning();
    return message!.id;
  }

  function resendAccepted(id = "resend_msg_quota"): Response {
    return new Response(JSON.stringify({ id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  describe("reservation primitives", () => {
    it("never grants more reservations than the daily limit under concurrency", async () => {
      const windows = quotaWindows("ep_concurrent", { day: 3 });

      const results = await Promise.all(
        Array.from({ length: 8 }, () => reserveProviderQuota(db, windows)),
      );

      expect(results.filter((result) => result.allowed)).toHaveLength(3);
      expect(await readCounter("ep_concurrent", "day")).toBe(3);
    });

    it("counts concurrency against the monthly window", async () => {
      const windows = quotaWindows("ep_monthly", { month: 2 });

      const results = await Promise.all(
        Array.from({ length: 5 }, () => reserveProviderQuota(db, windows)),
      );

      expect(results.filter((result) => result.allowed)).toHaveLength(2);
      expect(await readCounter("ep_monthly", "month")).toBe(2);
    });

    it("keeps the stored count at the limit after a refused reservation", async () => {
      const windows = quotaWindows("ep_refused", { day: 2, month: 10 });

      await expect(reserveProviderQuota(db, windows)).resolves.toMatchObject({ allowed: true });
      await expect(reserveProviderQuota(db, windows)).resolves.toMatchObject({ allowed: true });
      const refused = await reserveProviderQuota(db, windows);

      expect(refused).toMatchObject({ allowed: false, window: "day", limit: 2 });
      expect(await readCounter("ep_refused", "day")).toBe(2);
      expect(await readCounter("ep_refused", "month")).toBe(2);
    });

    it("isolates counters per connection", async () => {
      const first = quotaWindows("ep_iso_a", { day: 1 });
      const second = quotaWindows("ep_iso_b", { day: 1 });

      await expect(reserveProviderQuota(db, first)).resolves.toMatchObject({ allowed: true });
      await expect(reserveProviderQuota(db, first)).resolves.toMatchObject({ allowed: false });
      await expect(reserveProviderQuota(db, second)).resolves.toMatchObject({ allowed: true });
    });

    it("resets the daily counter at UTC midnight", async () => {
      const lateEvening = Date.UTC(2026, 10, 6, 23, 59, 59);
      const nextMorning = Date.UTC(2026, 10, 7, 8, 0, 0);
      const before = buildProviderQuotaWindows({
        organizationId: TEST_ORG.id,
        providerId: "ep_rollover",
        dailyLimit: 1,
        monthlyLimit: null,
        now: lateEvening,
      });
      const after = buildProviderQuotaWindows({
        organizationId: TEST_ORG.id,
        providerId: "ep_rollover",
        dailyLimit: 1,
        monthlyLimit: null,
        now: nextMorning,
      });

      await expect(reserveProviderQuota(db, before, lateEvening)).resolves.toMatchObject({
        allowed: true,
      });
      await expect(reserveProviderQuota(db, before, lateEvening)).resolves.toMatchObject({
        allowed: false,
      });
      await expect(reserveProviderQuota(db, after, nextMorning)).resolves.toMatchObject({
        allowed: true,
      });
      expect(before.day!.expiresAt).toBe(after.day!.windowStart * DAY_SECONDS);
      expect(after.day!.key).not.toBe(before.day!.key);
    });

    it("resets the monthly counter at the UTC month boundary", async () => {
      const lastDayOfMonth = Date.UTC(2026, 10, 30, 23, 59, 59);
      const firstDayOfNextMonth = Date.UTC(2026, 11, 1, 0, 30, 0);
      const before = buildProviderQuotaWindows({
        organizationId: TEST_ORG.id,
        providerId: "ep_month_rollover",
        dailyLimit: null,
        monthlyLimit: 1,
        now: lastDayOfMonth,
      });
      const after = buildProviderQuotaWindows({
        organizationId: TEST_ORG.id,
        providerId: "ep_month_rollover",
        dailyLimit: null,
        monthlyLimit: 1,
        now: firstDayOfNextMonth,
      });

      await expect(reserveProviderQuota(db, before, lastDayOfMonth)).resolves.toMatchObject({
        allowed: true,
      });
      await expect(reserveProviderQuota(db, before, lastDayOfMonth)).resolves.toMatchObject({
        allowed: false,
      });
      await expect(reserveProviderQuota(db, after, firstDayOfNextMonth)).resolves.toMatchObject({
        allowed: true,
      });
      expect(before.month!.key).not.toBe(after.month!.key);
    });

    it("returns a released reservation to the pool", async () => {
      const windows = quotaWindows("ep_release", { day: 1, month: 5 });
      const reservation = await reserveProviderQuota(db, windows);

      expect(reservation.allowed).toBe(true);
      if (!reservation.allowed) return;

      await releaseProviderQuota(db, reservation.windows);
      await expect(reserveProviderQuota(db, windows)).resolves.toMatchObject({ allowed: true });
      expect(await readCounter("ep_release", "day")).toBe(1);
    });

    it("reports day and month usage per connection", async () => {
      await reserveProviderQuota(db, quotaWindows("ep_usage", { day: 5, month: 50 }));
      await reserveProviderQuota(db, quotaWindows("ep_usage", { day: 5, month: 50 }));

      const usage = await getProviderQuotaUsage(db, TEST_ORG.id, ["ep_usage", "ep_untouched"]);

      expect(usage).toEqual({
        ep_usage: { dayUsed: 2, monthUsed: 2 },
        ep_untouched: { dayUsed: 0, monthUsed: 0 },
      });
    });
  });

  describe("send engine enforcement", () => {
    it("skips a connection at its daily limit and delivers through the next", async () => {
      await setupOrg();
      await addResendConnection({
        id: FIRST_PROVIDER_ID,
        displayName: "Resend A",
        priority: 10,
        dailyLimit: 1,
      });
      await addResendConnection({ id: SECOND_PROVIDER_ID, displayName: "Resend B", priority: 20 });
      const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(resendAccepted()));
      vi.stubGlobal("fetch", fetchMock);

      const first = await processMessage(await createQueuedMessage("First"));
      const second = await processMessage(await createQueuedMessage("Second"));

      expect(first.status).toBe("delivered");
      expect(first.providerId).toBe(FIRST_PROVIDER_ID);
      expect(second.status).toBe("delivered");
      expect(second.providerId).toBe(SECOND_PROVIDER_ID);
      expect(second.failures?.[0]?.errorCode).toBe("PROVIDER_LIMIT_REACHED");
      expect(second.errorCode).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(await readCounter(FIRST_PROVIDER_ID, "day")).toBe(1);
    });

    it("fails with provider_limit_reached when every connection is exhausted", async () => {
      await setupOrg();
      await addResendConnection({
        id: FIRST_PROVIDER_ID,
        displayName: "Resend A",
        priority: 10,
        dailyLimit: 1,
      });
      const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(resendAccepted()));
      vi.stubGlobal("fetch", fetchMock);

      await processMessage(await createQueuedMessage("First"));
      const exhaustedMessageId = await createQueuedMessage("Second");
      const result = await processMessage(exhaustedMessageId);

      expect(result.status).toBe("all_providers_failed");
      expect(result.errorCode).toBe("PROVIDER_LIMIT_REACHED");
      expect(result.error).toContain("Daily send limit of 1 emails reached");
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const attempts = await db
        .select()
        .from(schema.sendAttempts)
        .where(eq(schema.sendAttempts.emailMessageId, exhaustedMessageId));
      expect(attempts).toHaveLength(0);

      const [stored] = await db
        .select()
        .from(schema.emailMessages)
        .where(eq(schema.emailMessages.id, exhaustedMessageId));
      expect(stored!.status).toBe("all_providers_failed");
    });

    it("keeps the reserved unit when the outcome is ambiguous", async () => {
      await setupOrg();
      await addResendConnection({
        id: FIRST_PROVIDER_ID,
        displayName: "Resend A",
        priority: 10,
        dailyLimit: 1,
      });
      const abortError = new Error("Request to Resend timed out after 10 seconds");
      abortError.name = "AbortError";
      const fetchMock = vi.fn().mockRejectedValue(abortError);
      vi.stubGlobal("fetch", fetchMock);

      const ambiguous = await processMessage(await createQueuedMessage("Ambiguous"));

      expect(ambiguous.status).toBe("pending_reconciliation");
      expect(await readCounter(FIRST_PROVIDER_ID, "day")).toBe(1);

      const blocked = await processMessage(await createQueuedMessage("Blocked"));

      expect(blocked.status).toBe("all_providers_failed");
      expect(blocked.errorCode).toBe("PROVIDER_LIMIT_REACHED");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("releases the reservation of a definitively failed attempt before failing over", async () => {
      await setupOrg();
      await addResendConnection({
        id: FIRST_PROVIDER_ID,
        displayName: "Resend A",
        priority: 10,
        dailyLimit: 5,
      });
      await addResendConnection({
        id: SECOND_PROVIDER_ID,
        displayName: "Resend B",
        priority: 20,
        dailyLimit: 5,
      });
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ name: "internal_server_error" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          }),
        )
        .mockImplementation(() => Promise.resolve(resendAccepted()));
      vi.stubGlobal("fetch", fetchMock);

      const result = await processMessage(await createQueuedMessage());

      expect(result.status).toBe("delivered");
      expect(result.providerId).toBe(SECOND_PROVIDER_ID);
      expect(await readCounter(FIRST_PROVIDER_ID, "day")).toBe(0);
      expect(await readCounter(SECOND_PROVIDER_ID, "day")).toBe(1);
    });
  });
});
