import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/plan-limits", () => ({
  assertTeamMemberCap: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { assertTeamMemberCap } from "@/lib/plan-limits";
import { recordAudit } from "@/actions/_lib/audit";
import { addMember } from "@/actions/organization-members/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAssertCap = vi.mocked(assertTeamMemberCap);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return {
    id: "mem_001",
    organizationId: "org_001",
    userId: "user_1",
    role,
    user: { id: "user_1", email: "admin@test.com", name: "Admin", role: "user" },
  } as unknown as Membership;
}

const MEMBER_ROW = {
  id: "mem_002",
  organizationId: "org_001",
  userId: "user_2",
  role: "member",
  createdAt: "2026-09-23T00:00:00.000Z",
};

function mockDb(options: {
  existing?: Record<string, unknown>[];
  insertRows?: Record<string, unknown>[];
}): ReturnType<typeof vi.fn> {
  const values = vi.fn().mockReturnValue({
    returning: vi.fn().mockResolvedValue(options.insertRows ?? [MEMBER_ROW]),
  });
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(options.existing ?? []),
    }),
    insert: vi.fn().mockReturnValue({ values }),
  } as unknown as ReturnType<typeof getDb>);
  return values;
}

describe("addMember", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedAssertCap.mockResolvedValue(undefined);
    mockDb({});
  });

  it("adds a member with the default member role", async () => {
    const values = mockDb({});

    const result = await addMember({ organizationId: "org_001", userId: "user_2" });

    expect(result).toEqual(MEMBER_ROW);
    expect(values).toHaveBeenCalledWith({
      organizationId: "org_001",
      userId: "user_2",
      role: "member",
    });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        actorUserId: "user_1",
        action: "member.added",
        targetType: "organization_member",
        targetId: "mem_002",
      }),
    );
  });

  it("adds a member with an explicit admin role", async () => {
    const values = mockDb({ insertRows: [{ ...MEMBER_ROW, role: "admin" }] });

    const result = await addMember({
      organizationId: "org_001",
      userId: "user_2",
      role: "admin",
    });

    expect(result.role).toBe("admin");
    expect(values).toHaveBeenCalledWith({
      organizationId: "org_001",
      userId: "user_2",
      role: "admin",
    });
  });

  it("lets an owner assign the owner role", async () => {
    const values = mockDb({ insertRows: [{ ...MEMBER_ROW, role: "owner" }] });

    const result = await addMember({
      organizationId: "org_001",
      userId: "user_2",
      role: "owner",
    });

    expect(result.role).toBe("owner");
    expect(values).toHaveBeenCalledWith({
      organizationId: "org_001",
      userId: "user_2",
      role: "owner",
    });
  });

  it("blocks admins from assigning the owner role", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));

    await expect(
      addMember({ organizationId: "org_001", userId: "user_2", role: "owner" }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Only owners can assign the owner role",
    });
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(addMember({ organizationId: "org_001", userId: "user_2" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
  });

  it("returns 409 when the user is already a member", async () => {
    mockDb({ existing: [{ id: "mem_existing" }] });

    await expect(addMember({ organizationId: "org_001", userId: "user_2" })).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "User is already a member",
    });
  });

  it("throws 400 for an invalid role", async () => {
    await expect(
      addMember({ organizationId: "org_001", userId: "user_2", role: "superuser" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when organizationId or userId is missing", async () => {
    await expect(addMember({ organizationId: "", userId: "user_2" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(addMember({ organizationId: "org_001", userId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 500 when the insert returns no row", async () => {
    mockDb({ insertRows: [] });

    await expect(addMember({ organizationId: "org_001", userId: "user_2" })).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
    });
  });

  it("checks the team-member cap before inserting and propagates cap failures", async () => {
    mockedAssertCap.mockRejectedValue(new Error("team is full"));

    await expect(addMember({ organizationId: "org_001", userId: "user_2" })).rejects.toThrow(
      "team is full",
    );
    expect(mockedAssertCap).toHaveBeenCalledWith("org_001");
  });
});
