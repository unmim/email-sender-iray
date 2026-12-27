import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  getSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  getOrgPlanLimits: vi.fn(),
  isUnlimited: vi.fn((limit: number) => limit <= -1),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getOrgPlanLimits, type PlanLimits } from "@/lib/plan-limits";
import { getScheduledEmailLimits } from "@/actions/email-schedules/scheduled-limits";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedGetOrgPlanLimits = vi.mocked(getOrgPlanLimits);

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function memberMembership(): Membership {
  return {
    role: "admin",
    userId: "user_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
    user: { name: "E2E Admin" },
  } as unknown as Membership;
}

function planLimits(overrides: Partial<PlanLimits> = {}): PlanLimits {
  return {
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
    ...overrides,
  };
}

interface MockedQuery {
  select: ReturnType<typeof vi.fn>;
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
}

function mockDbWithPendingCount(value: number): MockedQuery {
  const where = vi.fn().mockResolvedValue([{ value }]);
  const from = vi.fn().mockReturnValue({ where });
  const select = vi.fn().mockReturnValue({ from });
  mockedGetDb.mockReturnValue({ select } as unknown as ReturnType<typeof getDb>);
  return { select, from, where };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedVerifyMembership.mockResolvedValue(memberMembership());
  mockedGetOrgPlanLimits.mockResolvedValue(planLimits());
});

describe("getScheduledEmailLimits", () => {
  it("returns the org's plan limits and the remaining pending slots", async () => {
    const query = mockDbWithPendingCount(3);

    const limits = await getScheduledEmailLimits({ organizationId: ORGANIZATION_ID });

    expect(mockedVerifyMembership).toHaveBeenCalledWith(ORGANIZATION_ID);
    expect(mockedGetOrgPlanLimits).toHaveBeenCalledWith(ORGANIZATION_ID);
    expect(query.select).toHaveBeenCalledTimes(1);
    expect(limits).toEqual({
      maxPendingScheduledEmails: 10,
      maxScheduleHorizonDays: 14,
      pendingScheduledCount: 3,
      remainingPendingSlots: 7,
    });
  });

  it("resolves the Free plan limits for an org without a subscription", async () => {
    mockDbWithPendingCount(0);
    mockedGetOrgPlanLimits.mockResolvedValue(
      planLimits({ maxPendingScheduledEmails: 10, maxScheduleHorizonDays: 14 }),
    );

    const limits = await getScheduledEmailLimits({ organizationId: ORGANIZATION_ID });

    expect(limits.maxPendingScheduledEmails).toBe(10);
    expect(limits.maxScheduleHorizonDays).toBe(14);
    expect(limits.remainingPendingSlots).toBe(10);
  });

  it("clamps remaining slots at zero when pending messages exceed the cap", async () => {
    mockDbWithPendingCount(12);

    const limits = await getScheduledEmailLimits({ organizationId: ORGANIZATION_ID });

    expect(limits.pendingScheduledCount).toBe(12);
    expect(limits.remainingPendingSlots).toBe(0);
  });

  it("reports unlimited remaining slots for an unlimited plan", async () => {
    mockDbWithPendingCount(4);
    mockedGetOrgPlanLimits.mockResolvedValue(
      planLimits({ maxPendingScheduledEmails: -1, maxScheduleHorizonDays: 365 }),
    );

    const limits = await getScheduledEmailLimits({ organizationId: ORGANIZATION_ID });

    expect(limits.maxPendingScheduledEmails).toBe(-1);
    expect(limits.remainingPendingSlots).toBeNull();
  });

  it("rejects a missing organizationId before touching the database", async () => {
    await expect(getScheduledEmailLimits({ organizationId: "" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      statusCode: 400,
    });

    expect(mockedVerifyMembership).not.toHaveBeenCalled();
    expect(mockedGetOrgPlanLimits).not.toHaveBeenCalled();
    expect(mockedGetDb).not.toHaveBeenCalled();
  });

  it("propagates a membership rejection without querying plan data", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getScheduledEmailLimits({ organizationId: ORGANIZATION_ID })).rejects.toThrow(
      "Not a member of this organization",
    );

    expect(mockedGetOrgPlanLimits).not.toHaveBeenCalled();
    expect(mockedGetDb).not.toHaveBeenCalled();
  });
});
