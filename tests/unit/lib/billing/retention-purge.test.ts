import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/plan-entitlement", () => ({ resolvePlanEntitlement: vi.fn() }));

import { resolvePlanEntitlement } from "@/lib/plan-entitlement";
import { retentionCutoffForOrg, purgeExpiredMessages } from "@/lib/billing/retention-purge";
import { emailMessages, rateLimits, webhookDeliveries } from "@/lib/db/schema";
import type { D1Db } from "@/lib/db/d1-client";

const mockedResolve = vi.mocked(resolvePlanEntitlement);

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

type Entitlement = Awaited<ReturnType<typeof resolvePlanEntitlement>>;

function entitlementWith(features: string): Entitlement {
  return {
    source: "free",
    plan: { features },
    includedVolume: 0,
    subscription: null,
    grant: null,
  } as unknown as Entitlement;
}

function featuresFor(dayLimit: number): string {
  return JSON.stringify({ logRetentionDays: dayLimit });
}

interface PurgeDbOptions {
  staleMessageOrgs?: string[];
  staleDeliveryOrgs?: string[];
  deletedMessages?: string[][];
  deletedDeliveries?: string[][];
  staleRateLimits?: string[];
}

interface CapturedConditions {
  messageDistinctWhere: unknown[];
  deliveryDistinctWhere: unknown[];
  messageDeleteWhere: unknown[];
  deliveryDeleteWhere: unknown[];
  rateLimitDeleteWhere: unknown[];
  messageDistinctProjection: unknown[];
  deliveryDistinctProjection: unknown[];
  messageReturningProjection: unknown[];
  deliveryReturningProjection: unknown[];
  rateLimitReturningProjection: unknown[];
}

function installPurgeDb(options: PurgeDbOptions = {}) {
  const conditions: CapturedConditions = {
    messageDistinctWhere: [],
    deliveryDistinctWhere: [],
    messageDeleteWhere: [],
    deliveryDeleteWhere: [],
    rateLimitDeleteWhere: [],
    messageDistinctProjection: [],
    deliveryDistinctProjection: [],
    messageReturningProjection: [],
    deliveryReturningProjection: [],
    rateLimitReturningProjection: [],
  };
  let messageDeleteIndex = 0;
  let deliveryDeleteIndex = 0;

  const selectDistinct = vi.fn((projection: unknown) => ({
    from: vi.fn((table: unknown) => ({
      where: vi.fn(async (condition: unknown) => {
        if (table === emailMessages) {
          conditions.messageDistinctProjection.push(projection);
          conditions.messageDistinctWhere.push(condition);
          return (options.staleMessageOrgs ?? []).map((organizationId) => ({ organizationId }));
        }
        if (table === webhookDeliveries) {
          conditions.deliveryDistinctProjection.push(projection);
          conditions.deliveryDistinctWhere.push(condition);
          return (options.staleDeliveryOrgs ?? []).map((organizationId) => ({ organizationId }));
        }
        throw new Error("Unexpected table in selectDistinct");
      }),
    })),
  }));

  const deleteFn = vi.fn((table: unknown) => ({
    where: vi.fn((condition: unknown) => ({
      returning: vi.fn(async (projection: unknown) => {
        if (table === emailMessages) {
          conditions.messageReturningProjection.push(projection);
          conditions.messageDeleteWhere.push(condition);
          const ids = options.deletedMessages?.[messageDeleteIndex] ?? [];
          messageDeleteIndex += 1;
          return ids.map((id) => ({ id }));
        }
        if (table === webhookDeliveries) {
          conditions.deliveryReturningProjection.push(projection);
          conditions.deliveryDeleteWhere.push(condition);
          const ids = options.deletedDeliveries?.[deliveryDeleteIndex] ?? [];
          deliveryDeleteIndex += 1;
          return ids.map((id) => ({ id }));
        }
        if (table === rateLimits) {
          conditions.rateLimitReturningProjection.push(projection);
          conditions.rateLimitDeleteWhere.push(condition);
          return (options.staleRateLimits ?? []).map((key) => ({ key }));
        }
        throw new Error("Unexpected table in delete");
      }),
    })),
  }));

  const db = { selectDistinct, delete: deleteFn } as unknown as D1Db;
  return { db, conditions, selectDistinct, deleteFn };
}

interface FlatSql {
  columns: string[];
  params: unknown[];
  operators: string[];
}

function flattenSql(node: unknown, out: FlatSql): void {
  if (node == null) return;
  if (typeof node === "string") {
    if (node.trim()) out.operators.push(node);
    return;
  }
  if (typeof node === "object") {
    const record = node as Record<string, unknown>;
    if (Array.isArray(record.queryChunks)) {
      for (const chunk of record.queryChunks) flattenSql(chunk, out);
      return;
    }
    if (Array.isArray(record.value)) {
      for (const item of record.value) flattenSql(item, out);
      return;
    }
    if (typeof record.name === "string" && typeof record.dataType === "string") {
      out.columns.push(record.name);
      return;
    }
    if ("value" in record) {
      out.params.push(record.value);
      return;
    }
  }
  out.params.push(node);
}

function inspectSql(condition: unknown): FlatSql {
  const out: FlatSql = { columns: [], params: [], operators: [] };
  flattenSql(condition, out);
  return out;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("retentionCutoffForOrg", () => {
  it("returns the plan-specific cutoff timestamp for a limited plan", async () => {
    const { db } = installPurgeDb();
    mockedResolve.mockResolvedValue(entitlementWith(featuresFor(30)));

    const cutoff = await retentionCutoffForOrg(db, "org_limited", NOW);

    expect(mockedResolve).toHaveBeenCalledWith(db, "org_limited");
    expect(cutoff).toBe(new Date(NOW - 30 * DAY_MS).toISOString());
  });

  it("returns null for unlimited retention", async () => {
    const { db } = installPurgeDb();
    mockedResolve.mockResolvedValue(entitlementWith(featuresFor(-1)));

    await expect(retentionCutoffForOrg(db, "org_enterprise", NOW)).resolves.toBeNull();
  });

  it("falls back to the Free-tier default when the feature is missing or invalid", async () => {
    const { db } = installPurgeDb();
    mockedResolve.mockResolvedValue(entitlementWith("{}"));

    const cutoff = await retentionCutoffForOrg(db, "org_default", NOW);

    expect(cutoff).toBe(new Date(NOW - 14 * DAY_MS).toISOString());
  });
});

describe("purgeExpiredMessages", () => {
  it("examines only organizations that hold rows older than the shortest retention", async () => {
    const { db, conditions } = installPurgeDb({
      staleMessageOrgs: ["org_messages"],
      staleDeliveryOrgs: ["org_deliveries"],
    });
    const expectedShortestCutoff = new Date(NOW - 14 * DAY_MS).toISOString();
    mockedResolve.mockResolvedValue(entitlementWith(featuresFor(-1)));

    const summary = await purgeExpiredMessages(db, NOW);

    expect(summary.orgsExamined).toBe(2);
    expect(conditions.messageDistinctProjection).toEqual([
      { organizationId: emailMessages.organizationId },
    ]);
    expect(conditions.deliveryDistinctProjection).toEqual([
      { organizationId: webhookDeliveries.organizationId },
    ]);
    const messageQuery = inspectSql(conditions.messageDistinctWhere[0]);
    const deliveryQuery = inspectSql(conditions.deliveryDistinctWhere[0]);
    expect(messageQuery.columns).toContain("created_at");
    expect(messageQuery.params).toContain(expectedShortestCutoff);
    expect(deliveryQuery.columns).toContain("created_at");
    expect(deliveryQuery.params).toContain(expectedShortestCutoff);
  });

  it("deduplicates organizations that appear in both stale queries", async () => {
    const { db } = installPurgeDb({
      staleMessageOrgs: ["org_shared"],
      staleDeliveryOrgs: ["org_shared"],
    });
    mockedResolve.mockResolvedValue(entitlementWith(featuresFor(-1)));

    const summary = await purgeExpiredMessages(db, NOW);

    expect(summary.orgsExamined).toBe(1);
    expect(mockedResolve).toHaveBeenCalledTimes(1);
  });

  it("deletes expired messages and deliveries using the organization's own cutoff", async () => {
    const { db, conditions } = installPurgeDb({
      staleMessageOrgs: ["org_a"],
      deletedMessages: [["msg_1", "msg_2"]],
      deletedDeliveries: [["del_1"]],
      staleRateLimits: ["window_old"],
    });
    mockedResolve.mockResolvedValue(entitlementWith(featuresFor(7)));
    const expectedCutoff = new Date(NOW - 7 * DAY_MS).toISOString();

    const summary = await purgeExpiredMessages(db, NOW);

    expect(summary).toEqual({
      orgsExamined: 1,
      messagesDeleted: 2,
      deliveriesDeleted: 1,
      rateLimitWindowsDeleted: 1,
    });
    expect(conditions.messageReturningProjection).toEqual([{ id: emailMessages.id }]);
    expect(conditions.deliveryReturningProjection).toEqual([{ id: webhookDeliveries.id }]);
    expect(conditions.rateLimitReturningProjection).toEqual([{ key: rateLimits.key }]);

    const messageDelete = inspectSql(conditions.messageDeleteWhere[0]);
    expect(messageDelete.columns).toEqual(
      expect.arrayContaining(["organization_id", "created_at"]),
    );
    expect(messageDelete.params).toEqual(expect.arrayContaining(["org_a", expectedCutoff]));

    const deliveryDelete = inspectSql(conditions.deliveryDeleteWhere[0]);
    expect(deliveryDelete.columns).toEqual(
      expect.arrayContaining(["organization_id", "created_at"]),
    );
    expect(deliveryDelete.params).toEqual(expect.arrayContaining(["org_a", expectedCutoff]));
  });

  it("skips deletes for organizations with unlimited retention", async () => {
    const { db, conditions } = installPurgeDb({
      staleMessageOrgs: ["org_unlimited"],
      staleDeliveryOrgs: ["org_unlimited"],
    });
    mockedResolve.mockResolvedValue(entitlementWith(featuresFor(-1)));

    const summary = await purgeExpiredMessages(db, NOW);

    expect(summary.orgsExamined).toBe(1);
    expect(summary.messagesDeleted).toBe(0);
    expect(summary.deliveriesDeleted).toBe(0);
    expect(conditions.messageDeleteWhere).toHaveLength(0);
    expect(conditions.deliveryDeleteWhere).toHaveLength(0);
  });

  it("applies the rate-limit purge grace window of one hour", async () => {
    const { db, conditions } = installPurgeDb();

    await purgeExpiredMessages(db, NOW);

    const rateCondition = inspectSql(conditions.rateLimitDeleteWhere[0]);
    expect(rateCondition.columns).toEqual(expect.arrayContaining(["expires_at"]));
    expect(rateCondition.params).toContain(Math.floor(NOW / 1000) - 3600);
  });

  it("returns a zero summary when there is nothing stale", async () => {
    const { db } = installPurgeDb();

    await expect(purgeExpiredMessages(db, NOW)).resolves.toEqual({
      orgsExamined: 0,
      messagesDeleted: 0,
      deliveriesDeleted: 0,
      rateLimitWindowsDeleted: 0,
    });
  });
});
