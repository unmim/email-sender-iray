import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/plan-queries", () => ({
  fetchActivePlanForOrg: vi.fn(),
}));
vi.mock("@/lib/plan-grants", () => ({
  fetchActiveGrantForOrg: vi.fn(),
}));

import { fetchActivePlanForOrg } from "@/lib/plan-queries";
import { fetchActiveGrantForOrg } from "@/lib/plan-grants";
import { resolvePlanEntitlement, FREE_PLAN } from "@/lib/plan-entitlement";
import { FREE_PLAN_INCLUDED_VOLUME } from "@/lib/plans-data";

const mockedFetchActivePlan = vi.mocked(fetchActivePlanForOrg);
const mockedFetchActiveGrant = vi.mocked(fetchActiveGrantForOrg);

const NOW = new Date("2026-11-09T12:00:00.000Z");

function subscribedPlan() {
  return {
    subscription: { id: "sub_001", status: "active" },
    plan: {
      id: "plan_pro",
      slug: "pro",
      name: "Pro",
      includedVolume: 250000,
      features: JSON.stringify({ maxTeamMembers: 20 }),
    },
  } as unknown as Awaited<ReturnType<typeof fetchActivePlanForOrg>>;
}

function grantedPlan() {
  return {
    grant: {
      id: "grant_001",
      organizationId: "org_001",
      planId: "plan_starter",
      startsAt: "2026-11-01T00:00:00.000Z",
      endsAt: null,
      revokedAt: null,
    },
    plan: {
      id: "plan_starter",
      slug: "starter",
      name: "Starter",
      includedVolume: 50000,
      features: JSON.stringify({ maxTeamMembers: 5 }),
    },
  } as unknown as Awaited<ReturnType<typeof fetchActiveGrantForOrg>>;
}

describe("resolvePlanEntitlement", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("prefers an entitled subscription over a manual grant", async () => {
    mockedFetchActivePlan.mockResolvedValue(subscribedPlan());
    mockedFetchActiveGrant.mockResolvedValue(grantedPlan());

    const entitlement = await resolvePlanEntitlement({} as never, "org_001", NOW);

    expect(entitlement.source).toBe("subscription");
    expect(entitlement.plan.slug).toBe("pro");
    expect(entitlement.includedVolume).toBe(250000);
    expect(entitlement.grant).toBeNull();
  });

  it("does not read grants when a subscription is already entitled", async () => {
    mockedFetchActivePlan.mockResolvedValue(subscribedPlan());

    await resolvePlanEntitlement({} as never, "org_001", NOW);

    expect(mockedFetchActiveGrant).not.toHaveBeenCalled();
  });

  it("falls back to the manual grant when there is no entitled subscription", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockedFetchActiveGrant.mockResolvedValue(grantedPlan());

    const entitlement = await resolvePlanEntitlement({} as never, "org_001", NOW);

    expect(entitlement.source).toBe("manual_grant");
    expect(entitlement.plan.slug).toBe("starter");
    expect(entitlement.includedVolume).toBe(50000);
    expect(entitlement.subscription).toBeNull();
  });

  it("falls back to the Free tier when there is neither", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockedFetchActiveGrant.mockResolvedValue(null);

    const entitlement = await resolvePlanEntitlement({} as never, "org_001", NOW);

    expect(entitlement.source).toBe("free");
    expect(entitlement.plan).toEqual(FREE_PLAN);
    expect(entitlement.includedVolume).toBe(FREE_PLAN_INCLUDED_VOLUME);
  });

  it("returns the canonical Free plan fields and limits", async () => {
    mockedFetchActivePlan.mockResolvedValue(null);
    mockedFetchActiveGrant.mockResolvedValue(null);

    const entitlement = await resolvePlanEntitlement({} as never, "org_001", NOW);

    expect(entitlement.plan).toMatchObject({
      id: "free",
      slug: "free",
      name: "Free",
      priceMicros: "0",
      includedVolume: 10000,
      overagePricePerEmailMicros: "0",
      isActive: true,
      createdAt: "1970-01-01T00:00:00.000Z",
    });
    expect(JSON.parse(entitlement.plan.features ?? "null")).toEqual({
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
      support: "community",
      maxPendingScheduledEmails: 10,
      maxScheduleHorizonDays: 14,
      maxActiveRecurringSchedules: 1,
      minRecurringIntervalMinutes: 1440,
    });
  });
});
