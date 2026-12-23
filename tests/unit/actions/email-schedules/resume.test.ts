import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  getSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/services/db", () => ({ createAuditLogInternal: vi.fn() }));
vi.mock("@/lib/recurring-limits", () => ({
  assertActiveRecurringScheduleCap: vi.fn(),
  assertRecurringInterval: vi.fn(),
}));
vi.mock("@/lib/cron", () => ({ getNextRunInstant: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { assertActiveRecurringScheduleCap, assertRecurringInterval } from "@/lib/recurring-limits";
import { getNextRunInstant } from "@/lib/cron";
import { resumeEmailSchedule } from "@/actions/email-schedules/resume";
import { PlanLimitError } from "@/domain/errors";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAssertCap = vi.mocked(assertActiveRecurringScheduleCap);
const mockedAssertInterval = vi.mocked(assertRecurringInterval);
const mockedGetNextRunInstant = vi.mocked(getNextRunInstant);

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const SCHEDULE_ID = "sched_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const NEXT_RUN = new Date("2026-11-03T09:00:00.000Z");

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membership(role = "admin"): Membership {
  return {
    role,
    userId: "user_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
    user: { name: "E2E Admin" },
  } as unknown as Membership;
}

function createMockDb(options: { existing?: unknown[]; updated?: unknown[] } = {}) {
  const set = vi.fn(() => ({
    where: vi.fn(() => ({
      returning: vi.fn(async () => options.updated ?? []),
    })),
  }));
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => options.existing ?? []),
        })),
      })),
    })),
    update: vi.fn(() => ({ set })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, set };
}

function existingSchedule(overrides: Record<string, unknown> = {}) {
  return {
    id: SCHEDULE_ID,
    status: "paused",
    cronExpression: "0 9 * * *",
    timeZone: "UTC",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
  mockedAssertCap.mockResolvedValue(undefined);
  mockedAssertInterval.mockResolvedValue(undefined);
  mockedGetNextRunInstant.mockReturnValue(NEXT_RUN);
});

describe("resumeEmailSchedule", () => {
  it("resumes a paused schedule and recomputes the next run from now", async () => {
    const { set } = createMockDb({
      existing: [existingSchedule()],
      updated: [{ id: SCHEDULE_ID }],
    });

    const result = await resumeEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID });

    expect(result).toEqual({ id: SCHEDULE_ID });
    expect(mockedAssertCap).toHaveBeenCalledWith(ORGANIZATION_ID);
    expect(mockedAssertInterval).toHaveBeenCalledWith(ORGANIZATION_ID, "0 9 * * *", "UTC");
    expect(set).toHaveBeenCalledWith({
      status: "active",
      nextRunAt: NEXT_RUN.toISOString(),
      updatedAt: expect.any(String),
    });
  });

  it("resumes a schedule stopped by plan enforcement", async () => {
    createMockDb({
      existing: [existingSchedule({ status: "error" })],
      updated: [{ id: SCHEDULE_ID }],
    });

    await expect(
      resumeEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID }),
    ).resolves.toEqual({ id: SCHEDULE_ID });
  });

  it("rejects an already-active schedule", async () => {
    const { db } = createMockDb({
      existing: [existingSchedule({ status: "active" })],
      updated: [{ id: SCHEDULE_ID }],
    });

    await expect(
      resumeEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(db.update).not.toHaveBeenCalled();
  });

  it("rejects when the organization is already at its active-schedule cap", async () => {
    const { db } = createMockDb({
      existing: [existingSchedule()],
      updated: [{ id: SCHEDULE_ID }],
    });
    mockedAssertCap.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows up to 1 active recurring schedules.",
        "maxActiveRecurringSchedules",
      ),
    );

    await expect(
      resumeEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED", statusCode: 402 });

    expect(db.update).not.toHaveBeenCalled();
  });

  it("rejects when the cadence is below the current plan floor", async () => {
    const { db } = createMockDb({
      existing: [existingSchedule({ cronExpression: "*/5 * * * *" })],
      updated: [{ id: SCHEDULE_ID }],
    });
    mockedAssertInterval.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows recurring schedules at most every 1440 minutes.",
        "minRecurringIntervalMinutes",
      ),
    );

    await expect(
      resumeEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED", statusCode: 402 });

    expect(db.update).not.toHaveBeenCalled();
  });

  it("returns 404 for another organization's schedule", async () => {
    createMockDb({ existing: [] });

    await expect(
      resumeEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });

  it("rejects a non-admin member", async () => {
    const { db } = createMockDb({ existing: [existingSchedule()] });
    mockedVerifyMembership.mockResolvedValue(membership("member"));

    await expect(
      resumeEmailSchedule({ id: SCHEDULE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    expect(db.update).not.toHaveBeenCalled();
  });
});
