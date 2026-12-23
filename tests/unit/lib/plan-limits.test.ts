import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/plan-queries", () => ({
  fetchActivePlanForOrg: vi.fn(),
  ENTITLED_SUBSCRIPTION_STATUSES: ["active", "past_due"],
}));
vi.mock("@/lib/plan-grants", () => ({
  fetchActiveGrantForOrg: vi.fn(),
}));

import { fetchActivePlanForOrg } from "@/lib/plan-queries";
import { fetchActiveGrantForOrg } from "@/lib/plan-grants";
import { getDb } from "@/lib/db/db";
import {
  parsePlanFeatures,
  isWithinLimit,
  isUnlimited,
  UNLIMITED,
  FREE_PLAN_LIMITS,
  assertAuditLogAccess,
  assertRecipientProfileCap,
  getOrgPlanLimitsWithDb,
} from "@/lib/plan-limits";
import { PlanLimitError } from "@/domain/errors";

const mockedFetchActivePlan = vi.mocked(fetchActivePlanForOrg);
const mockedFetchActiveGrant = vi.mocked(fetchActiveGrantForOrg);
const mockedGetDb = vi.mocked(getDb);

type ActivePlan = Awaited<ReturnType<typeof fetchActivePlanForOrg>>;

function entitledPlan(features: Record<string, unknown>): ActivePlan {
  return {
    subscription: {
      id: "sub_001",
      organizationId: "org_001",
      paddleSubscriptionId: "padd_sub_1",
      paddleCustomerId: "padd_cus_1",
      planId: "plan_pro",
      status: "active",
      currentPeriodStart: "2026-09-01T00:00:00.000Z",
      currentPeriodEnd: "2026-09-30T00:00:00.000Z",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    },
    plan: {
      id: "plan_pro",
      slug: "pro",
      name: "Pro",
      priceMicros: "59000000",
      billingPeriod: "monthly",
      includedVolume: 250000,
      overagePriceMicros: "500000",
      features: JSON.stringify(features),
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    },
  } as unknown as ActivePlan;
}

const FALLBACK_LIMITS = {
  maxTeamMembers: 2,
  maxConnectedProviders: 3,
  maxRoutingRules: 3,
  maxVerifiedDomains: 1,
  maxRecipientProfiles: 3,
  aiRequestsPerDay: 0,
  logRetentionDays: 14,
  auditLogAccess: false,
  logExport: false,
  advancedRouting: false,
  maxPendingScheduledEmails: 0,
  maxScheduleHorizonDays: 0,
  maxActiveRecurringSchedules: 0,
  minRecurringIntervalMinutes: 0,
};

describe("parsePlanFeatures", () => {
  it("falls back to fail-closed defaults (no AI quota) for null features", () => {
    const limits = parsePlanFeatures(null);
    expect(limits).toEqual(FALLBACK_LIMITS);
  });

  it("falls back to fail-closed defaults for undefined features", () => {
    const limits = parsePlanFeatures(undefined);
    expect(limits).toEqual(FALLBACK_LIMITS);
  });

  it("falls back to fail-closed defaults for invalid JSON", () => {
    const limits = parsePlanFeatures("{not valid json");
    expect(limits).toEqual(FALLBACK_LIMITS);
  });

  it("falls back per-field for partially invalid values", () => {
    const limits = parsePlanFeatures(
      JSON.stringify({
        maxTeamMembers: "many",
        maxConnectedProviders: 8,
        auditLogAccess: "yes",
        logRetentionDays: 45,
      }),
    );
    expect(limits.maxTeamMembers).toBe(FREE_PLAN_LIMITS.maxTeamMembers);
    expect(limits.maxConnectedProviders).toBe(8);
    expect(limits.auditLogAccess).toBe(false);
    expect(limits.logRetentionDays).toBe(45);
  });

  it("parses a full plan feature object", () => {
    const limits = parsePlanFeatures(
      JSON.stringify({
        maxTeamMembers: 20,
        maxConnectedProviders: -1,
        maxRoutingRules: -1,
        maxVerifiedDomains: -1,
        logRetentionDays: 90,
        auditLogAccess: true,
        logExport: true,
        advancedRouting: true,
      }),
    );
    expect(limits).toEqual({
      maxTeamMembers: 20,
      maxConnectedProviders: -1,
      maxRoutingRules: -1,
      maxVerifiedDomains: -1,
      maxRecipientProfiles: 3,
      aiRequestsPerDay: 0,
      logRetentionDays: 90,
      auditLogAccess: true,
      logExport: true,
      advancedRouting: true,
      maxPendingScheduledEmails: 0,
      maxScheduleHorizonDays: 0,
      maxActiveRecurringSchedules: 0,
      minRecurringIntervalMinutes: 0,
    });
  });

  it("honors AI and recipient-profile entitlements when present", () => {
    const limits = parsePlanFeatures(
      JSON.stringify({ maxRecipientProfiles: 5, aiRequestsPerDay: 42 }),
    );
    expect(limits.maxRecipientProfiles).toBe(5);
    expect(limits.aiRequestsPerDay).toBe(42);
  });

  it("derives Free-tier limits from the canonical seed data", () => {
    expect(FREE_PLAN_LIMITS).toEqual({
      maxTeamMembers: 2,
      maxConnectedProviders: 3,
      maxRoutingRules: 3,
      maxVerifiedDomains: 1,
      maxRecipientProfiles: 3,
      aiRequestsPerDay: 10,
      logRetentionDays: 14,
      auditLogAccess: false,
      logExport: false,
      advancedRouting: false,
      maxPendingScheduledEmails: 10,
      maxScheduleHorizonDays: 14,
      maxActiveRecurringSchedules: 1,
      minRecurringIntervalMinutes: 1440,
    });
  });
});

describe("isUnlimited", () => {
  it("treats -1 and below as unlimited", () => {
    expect(isUnlimited(UNLIMITED)).toBe(true);
    expect(isUnlimited(-5)).toBe(true);
  });

  it("treats 0 and positive numbers as limited", () => {
    expect(isUnlimited(0)).toBe(false);
    expect(isUnlimited(3)).toBe(false);
  });
});

describe("isWithinLimit", () => {
  it("always passes when the limit is unlimited", () => {
    expect(isWithinLimit(9999, UNLIMITED)).toBe(true);
  });

  it("passes when the current count is below the limit", () => {
    expect(isWithinLimit(2, 3)).toBe(true);
  });

  it("fails when the current count equals the limit", () => {
    expect(isWithinLimit(3, 3)).toBe(false);
  });

  it("fails when the current count exceeds the limit", () => {
    expect(isWithinLimit(4, 3)).toBe(false);
  });
});

describe("assertRecipientProfileCap", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("throws PlanLimitError with maxRecipientProfiles at the Free cap", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockCountDb(3);

    await expect(assertRecipientProfileCap("org_001")).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxRecipientProfiles",
    });
  });

  it("passes below the Free cap", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockCountDb(2);

    await expect(assertRecipientProfileCap("org_001")).resolves.toBeUndefined();
  });

  it("passes when the plan allows unlimited profiles", async () => {
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxRecipientProfiles: -1, aiRequestsPerDay: 100 }),
    );
    mockCountDb(99);

    await expect(assertRecipientProfileCap("org_001")).resolves.toBeUndefined();
  });

  it("falls back to the default cap for an entitled plan without the entitlement", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({}));
    mockCountDb(0);

    await expect(assertRecipientProfileCap("org_001")).resolves.toBeUndefined();

    mockCountDb(5);
    await expect(assertRecipientProfileCap("org_001")).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "maxRecipientProfiles",
    });
  });

  it("throws PlanLimitError when the profile count exceeds the entitlement", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockCountDb(50);

    await expect(assertRecipientProfileCap("org_001")).rejects.toBeInstanceOf(PlanLimitError);
  });
});

describe("assertAuditLogAccess", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("throws PlanLimitError with limitKey auditLogAccess for Free (no entitled subscription)", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);

    await expect(assertAuditLogAccess("org_001")).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "auditLogAccess",
    });
    expect(mockedFetchActivePlan.mock.calls[0]?.[1]).toBe("org_001");
  });

  it("passes when the entitled plan includes audit log access", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({ auditLogAccess: true }));

    await expect(assertAuditLogAccess("org_001")).resolves.toBeUndefined();
  });

  it("blocks an entitled plan whose features omit or disable audit log access", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({}));

    await expect(assertAuditLogAccess("org_001")).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "auditLogAccess",
    });

    mockedFetchActivePlan.mockResolvedValue(entitledPlan({ auditLogAccess: false }));

    await expect(assertAuditLogAccess("org_001")).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "auditLogAccess",
    });
  });
});

function mockCountDb(countValue: number): void {
  const chain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue([{ value: countValue }]),
    then: (
      onfulfilled?: ((value: Array<{ value: number }>) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ): Promise<unknown> => Promise.resolve([{ value: countValue }]).then(onfulfilled, onrejected),
  };
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue(chain),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    batch: vi.fn(),
  } as unknown as ReturnType<typeof getDb>);
}

describe("assertSendingDomainCap", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("throws PlanLimitError with maxVerifiedDomains when above the Free cap", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockCountDb(1);

    const { assertSendingDomainCap } = await import("@/lib/plan-limits");

    await expect(assertSendingDomainCap("org_001")).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxVerifiedDomains",
    });
  });

  it("passes below the cap", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockCountDb(0);

    const { assertSendingDomainCap } = await import("@/lib/plan-limits");

    await expect(assertSendingDomainCap("org_001")).resolves.toBeUndefined();
  });

  it("passes when the plan allows unlimited domains", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({ maxVerifiedDomains: -1 }));
    mockCountDb(99);

    const { assertSendingDomainCap } = await import("@/lib/plan-limits");

    await expect(assertSendingDomainCap("org_001")).resolves.toBeUndefined();
  });
});

describe("assertScheduledEmailCap", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("throws PlanLimitError with maxPendingScheduledEmails at the Free cap (10 pending)", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockCountDb(10);

    const { assertScheduledEmailCap } = await import("@/lib/plan-limits");

    await expect(assertScheduledEmailCap("org_001")).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxPendingScheduledEmails",
    });
  });

  it("passes below the Free cap", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockCountDb(9);

    const { assertScheduledEmailCap } = await import("@/lib/plan-limits");

    await expect(assertScheduledEmailCap("org_001")).resolves.toBeUndefined();
  });

  it("passes when the plan allows unlimited pending scheduled emails", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({ maxPendingScheduledEmails: -1 }));
    mockCountDb(9999);

    const { assertScheduledEmailCap } = await import("@/lib/plan-limits");

    await expect(assertScheduledEmailCap("org_001")).resolves.toBeUndefined();
  });

  it("fails closed for an entitled plan without the entitlement", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({}));
    mockCountDb(0);

    const { assertScheduledEmailCap } = await import("@/lib/plan-limits");

    await expect(assertScheduledEmailCap("org_001")).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "maxPendingScheduledEmails",
    });
  });
});

describe("assertScheduleHorizon", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("rejects a past date with a clear error", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);

    const { assertScheduleHorizon } = await import("@/lib/plan-limits");
    const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    await expect(assertScheduleHorizon("org_001", past)).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxScheduleHorizonDays",
    });
  });

  it("rejects a date less than 60 seconds ahead", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);

    const { assertScheduleHorizon } = await import("@/lib/plan-limits");
    const soon = new Date(Date.now() + 30 * 1000).toISOString();

    await expect(assertScheduleHorizon("org_001", soon)).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "maxScheduleHorizonDays",
    });
  });

  it("rejects a date beyond the Free horizon (14 days)", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);

    const { assertScheduleHorizon } = await import("@/lib/plan-limits");
    const tooFar = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString();

    await expect(assertScheduleHorizon("org_001", tooFar)).rejects.toMatchObject({
      statusCode: 402,
      limitKey: "maxScheduleHorizonDays",
    });
  });

  it("accepts a date at the edge of the Free horizon (14 days ahead)", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);

    const { assertScheduleHorizon } = await import("@/lib/plan-limits");
    const edge = new Date(Date.now() + 13 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000).toISOString();

    await expect(assertScheduleHorizon("org_001", edge)).resolves.toBeUndefined();
  });

  it("passes when the plan allows an unlimited horizon", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({ maxScheduleHorizonDays: -1 }));

    const { assertScheduleHorizon } = await import("@/lib/plan-limits");
    const farFuture = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000).toISOString();

    await expect(assertScheduleHorizon("org_001", farFuture)).resolves.toBeUndefined();
  });

  it("still enforces the minimum lead time when the horizon is unlimited", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({ maxScheduleHorizonDays: -1 }));

    const { assertScheduleHorizon } = await import("@/lib/plan-limits");
    const soon = new Date(Date.now() + 30 * 1000).toISOString();

    await expect(assertScheduleHorizon("org_001", soon)).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxScheduleHorizonDays",
    });
  });
});

describe("getOrgPlanLimitsWithDb", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  const injectedDb = {} as Parameters<typeof getOrgPlanLimitsWithDb>[0];

  it("returns the Free limits when the injected db finds no entitled subscription", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);

    const limits = await getOrgPlanLimitsWithDb(injectedDb, "org_001");

    expect(mockedFetchActivePlan).toHaveBeenCalledWith(injectedDb, "org_001");
    expect(limits).toEqual(FREE_PLAN_LIMITS);
  });

  it("parses the entitled plan features from the injected db", async () => {
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({
        maxPendingScheduledEmails: 5000,
        maxScheduleHorizonDays: 365,
        maxActiveRecurringSchedules: 100,
        minRecurringIntervalMinutes: 5,
      }),
    );

    const limits = await getOrgPlanLimitsWithDb(injectedDb, "org_001");

    expect(limits.maxPendingScheduledEmails).toBe(5000);
    expect(limits.maxScheduleHorizonDays).toBe(365);
    expect(limits.maxActiveRecurringSchedules).toBe(100);
    expect(limits.minRecurringIntervalMinutes).toBe(5);
  });

  it("fails closed for an entitled plan that omits the scheduling keys", async () => {
    mockedFetchActivePlan.mockResolvedValue(entitledPlan({}));

    const limits = await getOrgPlanLimitsWithDb(injectedDb, "org_001");

    expect(limits.maxPendingScheduledEmails).toBe(0);
    expect(limits.maxActiveRecurringSchedules).toBe(0);
    expect(limits.minRecurringIntervalMinutes).toBe(0);
  });

  it("uses the manually granted plan limits when there is no entitled subscription", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockedFetchActiveGrant.mockResolvedValue({
      grant: {
        id: "grant_001",
        organizationId: "org_001",
        planId: "plan_pro",
        startsAt: "2026-01-01T00:00:00.000Z",
        endsAt: null,
        revokedAt: null,
      },
      plan: {
        id: "plan_pro",
        slug: "pro",
        features: JSON.stringify({ maxTeamMembers: 20, maxPendingScheduledEmails: 1000 }),
      },
    } as unknown as Awaited<ReturnType<typeof fetchActiveGrantForOrg>>);

    const limits = await getOrgPlanLimitsWithDb(injectedDb, "org_001");

    expect(limits.maxTeamMembers).toBe(20);
    expect(limits.maxPendingScheduledEmails).toBe(1000);
  });
});
