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
import { deleteEmailSchedule } from "@/actions/email-schedules/delete";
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

function mockDeleteDb(rows: unknown[]) {
  const returning = vi.fn(async () => rows);
  const db = {
    delete: vi.fn(() => ({
      where: vi.fn(() => ({ returning })),
    })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, returning };
}

beforeEach(() => {
  vi.resetAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
  mockedAudit.mockResolvedValue({} as never);
});

describe("deleteEmailSchedule", () => {
  it("validates required identifiers before authorizing or writing", async () => {
    const { db } = mockDeleteDb([]);
    await expect(deleteEmailSchedule({ id: "", organizationId: ORG_ID })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "id is required",
    });
    await expect(
      deleteEmailSchedule({ id: SCHEDULE_ID, organizationId: "" }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "organizationId is required",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
  });

  it("rejects members who are not owners or admins", async () => {
    const { db } = mockDeleteDb([{ id: SCHEDULE_ID }]);
    mockedVerifyMembership.mockResolvedValue(membership("member"));

    await expect(
      deleteEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Only owners and admins can delete email schedules",
    });
    expect(db.delete).not.toHaveBeenCalled();
  });

  it("returns 404 when the organization is not visible to the caller", async () => {
    mockDeleteDb([]);
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError());

    await expect(
      deleteEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Email schedule not found",
    });
  });

  it("returns 404 when the schedule does not belong to the organization", async () => {
    mockDeleteDb([]);

    await expect(
      deleteEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Email schedule not found",
    });
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("deletes a schedule and records an audit entry", async () => {
    const { returning } = mockDeleteDb([{ id: SCHEDULE_ID }]);

    const result = await deleteEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID });

    expect(result).toEqual({ id: SCHEDULE_ID });
    expect(returning).toHaveBeenCalledTimes(1);
    expect(returning).toHaveBeenCalledWith({ id: emailSchedules.id });
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG_ID,
        actorUserId: "user_1",
        action: "email_schedule.deleted",
        targetType: "email_schedule",
        targetId: SCHEDULE_ID,
      }),
    );
  });

  it("allows an owner to delete a schedule", async () => {
    mockDeleteDb([{ id: SCHEDULE_ID }]);
    mockedVerifyMembership.mockResolvedValue(membership("owner"));

    await expect(deleteEmailSchedule({ id: SCHEDULE_ID, organizationId: ORG_ID })).resolves.toEqual(
      { id: SCHEDULE_ID },
    );
  });
});
