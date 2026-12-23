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
import { getDb } from "@/lib/db/db";
import {
  assertActiveRecurringScheduleCap,
  assertRecurringInterval,
  getMinimumCronIntervalMinutes,
  recurringPlanFailure,
} from "@/lib/recurring-limits";
import { FREE_PLAN_LIMITS, type PlanLimits } from "@/lib/plan-limits";
import { PlanLimitError } from "@/domain/errors";

const mockedFetchActivePlan = vi.mocked(fetchActivePlanForOrg);
const mockedGetDb = vi.mocked(getDb);

type ActivePlan = Awaited<ReturnType<typeof fetchActivePlanForOrg>>;

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";

function entitledPlan(features: Record<string, unknown>): ActivePlan {
  return {
    subscription: { id: "sub_001" },
    plan: { id: "plan_pro", slug: "pro", features: JSON.stringify(features) },
  } as unknown as ActivePlan;
}

function planLimits(overrides: Partial<PlanLimits> = {}): PlanLimits {
  return { ...FREE_PLAN_LIMITS, ...overrides };
}

function mockActiveScheduleCount(value: number) {
  const where = vi.fn(async () => [{ value }]);
  const from = vi.fn(() => ({ where }));
  const select = vi.fn(() => ({ from }));
  mockedGetDb.mockReturnValue({ select } as unknown as ReturnType<typeof getDb>);
  return { select, from, where };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedFetchActivePlan.mockResolvedValue(null);
});

describe("getMinimumCronIntervalMinutes", () => {
  const from = new Date("2026-11-02T00:00:00.000Z");

  it("returns the step of a sub-hourly expression", () => {
    expect(getMinimumCronIntervalMinutes("*/5 * * * *", "UTC", from)).toBe(5);
  });

  it("returns 60 for an hourly expression", () => {
    expect(getMinimumCronIntervalMinutes("0 * * * *", "UTC", from)).toBe(60);
  });

  it("returns 1440 for a daily expression", () => {
    expect(getMinimumCronIntervalMinutes("0 9 * * *", "UTC", from)).toBe(1440);
  });

  it("returns the smallest gap when a month has consecutive matching days", () => {
    expect(
      getMinimumCronIntervalMinutes("0 0 1,2 * *", "UTC", new Date("2026-10-31T23:00:00.000Z")),
    ).toBe(1440);
  });

  it("returns 10080 for a weekly expression", () => {
    expect(getMinimumCronIntervalMinutes("0 0 * * 1", "UTC", from)).toBe(10080);
  });

  it("returns 40320 for a monthly expression (shortest month in the sample)", () => {
    expect(getMinimumCronIntervalMinutes("0 0 1 * *", "UTC", from)).toBe(40320);
  });

  it("returns 2103840 for a leap-day expression (four-year gap)", () => {
    const afterLeapDay = new Date("2024-02-29T12:00:00.000Z");
    expect(getMinimumCronIntervalMinutes("0 0 29 2 *", "UTC", afterLeapDay)).toBe(2103840);
  });

  it("returns null for an expression that never fires", () => {
    expect(getMinimumCronIntervalMinutes("0 0 30 2 *", "UTC", from)).toBeNull();
  });
});

describe("assertActiveRecurringScheduleCap", () => {
  it("passes when the organization is below the Free cap", async () => {
    const { select } = mockActiveScheduleCount(0);

    await expect(assertActiveRecurringScheduleCap(ORGANIZATION_ID)).resolves.toBeUndefined();
    expect(select).toHaveBeenCalledTimes(1);
  });

  it("throws PlanLimitError with maxActiveRecurringSchedules at the Free cap", async () => {
    mockActiveScheduleCount(1);

    await expect(assertActiveRecurringScheduleCap(ORGANIZATION_ID)).rejects.toMatchObject({
      name: "PlanLimitError",
      code: "PLAN_LIMIT_REACHED",
      statusCode: 402,
      limitKey: "maxActiveRecurringSchedules",
    });
  });

  it("fails closed when the plan does not include recurring schedules", async () => {
    const { select } = mockActiveScheduleCount(0);
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxActiveRecurringSchedules: 0, minRecurringIntervalMinutes: 0 }),
    );

    await expect(assertActiveRecurringScheduleCap(ORGANIZATION_ID)).rejects.toBeInstanceOf(
      PlanLimitError,
    );
    expect(select).not.toHaveBeenCalled();
  });

  it("passes without a query when the plan allows unlimited schedules", async () => {
    const { select } = mockActiveScheduleCount(0);
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxActiveRecurringSchedules: -1, minRecurringIntervalMinutes: 5 }),
    );

    await expect(assertActiveRecurringScheduleCap(ORGANIZATION_ID)).resolves.toBeUndefined();
    expect(select).not.toHaveBeenCalled();
  });
});

describe("assertRecurringInterval", () => {
  it("passes when the plan allows unlimited frequency", async () => {
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxActiveRecurringSchedules: -1, minRecurringIntervalMinutes: -1 }),
    );

    await expect(
      assertRecurringInterval(ORGANIZATION_ID, "*/5 * * * *", "UTC"),
    ).resolves.toBeUndefined();
  });

  it("fails closed when the plan does not include recurring schedules", async () => {
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxActiveRecurringSchedules: 0, minRecurringIntervalMinutes: 0 }),
    );

    await expect(
      assertRecurringInterval(ORGANIZATION_ID, "0 9 * * *", "UTC"),
    ).rejects.toMatchObject({ limitKey: "minRecurringIntervalMinutes" });
  });

  it("rejects an hourly expression on the Free plan (floor 1440)", async () => {
    await expect(
      assertRecurringInterval(ORGANIZATION_ID, "0 * * * *", "UTC"),
    ).rejects.toMatchObject({
      name: "PlanLimitError",
      limitKey: "minRecurringIntervalMinutes",
    });
  });

  it("accepts a daily expression at the Free floor", async () => {
    await expect(
      assertRecurringInterval(ORGANIZATION_ID, "0 9 * * *", "UTC"),
    ).resolves.toBeUndefined();
  });

  it("accepts a cadence equal to the entitled floor", async () => {
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxActiveRecurringSchedules: 25, minRecurringIntervalMinutes: 15 }),
    );

    await expect(
      assertRecurringInterval(ORGANIZATION_ID, "*/15 * * * *", "UTC"),
    ).resolves.toBeUndefined();
  });

  it("rejects a cadence below the entitled floor", async () => {
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxActiveRecurringSchedules: 25, minRecurringIntervalMinutes: 15 }),
    );

    await expect(assertRecurringInterval(ORGANIZATION_ID, "*/10 * * * *", "UTC")).rejects.toThrow(
      /at most every 15 minutes/,
    );
  });

  it("allows a weekly cadence on the Free plan (floor is one day)", async () => {
    await expect(
      assertRecurringInterval(ORGANIZATION_ID, "0 0 * * 1", "UTC"),
    ).resolves.toBeUndefined();
  });

  it("rejects a weekly cadence on a plan whose floor exceeds a week", async () => {
    mockedFetchActivePlan.mockResolvedValue(
      entitledPlan({ maxActiveRecurringSchedules: 25, minRecurringIntervalMinutes: 20160 }),
    );

    await expect(assertRecurringInterval(ORGANIZATION_ID, "0 0 * * 1", "UTC")).rejects.toThrow(
      /at most every 20160 minutes/,
    );
  });
});

describe("recurringPlanFailure", () => {
  it("fails closed when the plan drops recurring schedules entirely", () => {
    expect(
      recurringPlanFailure(
        planLimits({ maxActiveRecurringSchedules: 0, minRecurringIntervalMinutes: 0 }),
        "0 9 * * *",
        "UTC",
      ),
    ).toContain("no longer includes recurring email schedules");
  });

  it("fails closed when only the cap is zero", () => {
    expect(
      recurringPlanFailure(
        planLimits({ maxActiveRecurringSchedules: 0, minRecurringIntervalMinutes: 1440 }),
        "0 9 * * *",
        "UTC",
      ),
    ).not.toBeNull();
  });

  it("returns null when the entitlements are unlimited", () => {
    expect(
      recurringPlanFailure(
        planLimits({ maxActiveRecurringSchedules: -1, minRecurringIntervalMinutes: -1 }),
        "*/5 * * * *",
        "UTC",
      ),
    ).toBeNull();
  });

  it("stops a cadence below the floor with an actionable message", () => {
    const failure = recurringPlanFailure(
      planLimits({ maxActiveRecurringSchedules: 1, minRecurringIntervalMinutes: 1440 }),
      "0 * * * *",
      "UTC",
    );

    expect(failure).toContain("at most every 1440 minutes");
    expect(failure).toContain("runs every 60 minutes");
    expect(failure).toContain("resume");
  });

  it("allows a cadence at the floor", () => {
    expect(
      recurringPlanFailure(
        planLimits({ maxActiveRecurringSchedules: 1, minRecurringIntervalMinutes: 1440 }),
        "0 9 * * *",
        "UTC",
      ),
    ).toBeNull();
  });

  it("allows a weekly cadence that is above every configured floor", () => {
    expect(
      recurringPlanFailure(
        planLimits({ maxActiveRecurringSchedules: 1, minRecurringIntervalMinutes: 1440 }),
        "0 0 * * 1",
        "UTC",
      ),
    ).toBeNull();
  });

  it("stops a weekly cadence when the plan floor exceeds a week", () => {
    const failure = recurringPlanFailure(
      planLimits({ maxActiveRecurringSchedules: 1, minRecurringIntervalMinutes: 20160 }),
      "0 0 * * 1",
      "UTC",
    );

    expect(failure).toContain("at most every 20160 minutes");
    expect(failure).toContain("runs every 10080 minutes");
  });

  it("allows a monthly cadence on the Free floor", () => {
    expect(
      recurringPlanFailure(
        planLimits({ maxActiveRecurringSchedules: 1, minRecurringIntervalMinutes: 1440 }),
        "0 0 1 * *",
        "UTC",
      ),
    ).toBeNull();
  });
});
