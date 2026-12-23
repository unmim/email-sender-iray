import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/services/db", () => ({ createAuditLogInternal: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { createAuditLogInternal } from "@/lib/services/db";
import { pauseEmailSchedule } from "@/actions/email-schedules/pause";
import { AuthorizationError } from "@/domain/errors";
import { emailSchedules } from "@/lib/db/schema";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAudit = vi.mocked(createAuditLogInternal);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ORG_ID = "org_001";
const SCHEDULE_ID = "sched_001";

function membership(role = "admin"): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

function mockDb(options: { existing?: unknown[]; updated?: unknown[] } = {}) {
  const limit = vi.fn(async () => options.existing ?? []);
  const returning = vi.fn(async () => options.updated ?? []);
  const set = vi.fn(() => ({
    where: vi.fn(() => ({ returning })),
  }));
  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => ({ limit })),
    })),
  }));
  const db = {
    select,
    update: vi.fn(() => ({ set })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, set, select, returning };
}

beforeEach(() => {
  vi.resetAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
  mockedAudit.mockResolvedValue({} as never);
});

describe("pauseEmailSchedule", () => {
  it("validates required identifiers before authorizing or writing", async () => {
    const { db, select } = mockDb();
    await expect(pauseEmailSchedule({ id: "", organizationId: ORG_ID })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "id is required",
    });
    await expect(pauseEmailSchedule({ id: SCHEDULE_ID, organizationId: "" })).rejects.toMatchObject(
      {
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: "organizationId is required",
      },
    );
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("rejects members who are not owners or admins", async () => {
    const { db } = mockDb({ existing: [{ id: SCHEDULE_ID, status: "active" }] });
    mockedVerifyMembership.mockResolvedValue(membership("member"));

    await expect(
      pauseEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Only owners and admins can pause email schedules",
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("returns 404 when the organization is not visible to the caller", async () => {
    mockDb();
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError());

    await expect(
      pauseEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Email schedule not found",
    });
  });

  it("returns 404 when the schedule does not belong to the organization", async () => {
    mockDb({ existing: [] });

    await expect(
      pauseEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Email schedule not found",
    });
  });

  it("rejects pausing a schedule that is not active", async () => {
    const { db } = mockDb({ existing: [{ id: SCHEDULE_ID, status: "paused" }] });

    await expect(
      pauseEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Only active schedules can be paused",
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("pauses an active schedule and records an audit entry", async () => {
    const { select, returning, set } = mockDb({
      existing: [{ id: SCHEDULE_ID, status: "active" }],
      updated: [{ id: SCHEDULE_ID }],
    });

    const result = await pauseEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID });

    expect(result).toEqual({ id: SCHEDULE_ID });
    expect(set).toHaveBeenCalledWith({
      status: "paused",
      updatedAt: expect.any(String),
    });
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith({
      id: emailSchedules.id,
      status: emailSchedules.status,
    });
    expect(returning).toHaveBeenCalledWith({ id: emailSchedules.id });
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG_ID,
        actorUserId: "user_1",
        action: "email_schedule.paused",
        targetType: "email_schedule",
        targetId: SCHEDULE_ID,
      }),
    );
  });

  it("returns 404 when the update returns no row", async () => {
    mockDb({ existing: [{ id: SCHEDULE_ID, status: "active" }], updated: [] });

    await expect(
      pauseEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Email schedule not found",
    });
  });
});
