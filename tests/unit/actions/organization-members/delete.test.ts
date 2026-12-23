import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { removeMember } from "@/actions/organization-members/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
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

const TARGET_MEMBER = {
  id: "mem_002",
  organizationId: "org_001",
  userId: "user_2",
  role: "member",
  createdAt: "2026-09-23T00:00:00.000Z",
};

function mockDb(options: { target?: Record<string, unknown>[] }): ReturnType<typeof vi.fn> {
  const deleteWhere = vi.fn().mockResolvedValue(undefined);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(options.target ?? [TARGET_MEMBER]),
    }),
    delete: vi.fn().mockReturnValue({ where: deleteWhere }),
  } as unknown as ReturnType<typeof getDb>);
  return deleteWhere;
}

describe("removeMember", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDb({});
  });

  it("removes a member and returns success", async () => {
    const deleteWhere = mockDb({});

    const result = await removeMember({ id: "mem_002", organizationId: "org_001" });

    expect(result).toEqual({ success: true });
    expect(deleteWhere).toHaveBeenCalledTimes(1);
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        actorUserId: "user_1",
        action: "member.removed",
        targetType: "organization_member",
        targetId: "mem_002",
      }),
    );
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(removeMember({ id: "mem_002", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
  });

  it("throws 404 when the target member does not exist", async () => {
    mockDb({ target: [] });

    await expect(
      removeMember({ id: "mem_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("blocks admins from removing an owner", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));
    mockDb({ target: [{ ...TARGET_MEMBER, id: "mem_owner", role: "owner" }] });

    await expect(
      removeMember({ id: "mem_owner", organizationId: "org_001" }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Only owners can remove other owners",
    });
  });

  it("lets an owner remove another owner", async () => {
    const deleteWhere = mockDb({ target: [{ ...TARGET_MEMBER, id: "mem_owner", role: "owner" }] });

    const result = await removeMember({ id: "mem_owner", organizationId: "org_001" });

    expect(result).toEqual({ success: true });
    expect(deleteWhere).toHaveBeenCalledTimes(1);
  });

  it("throws 400 when id is missing", async () => {
    await expect(removeMember({ id: "", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });
});
