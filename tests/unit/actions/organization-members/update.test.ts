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
import { updateMemberRole } from "@/actions/organization-members/update";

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

function mockDb(options: {
  target?: Record<string, unknown>[];
  updateRows?: Record<string, unknown>[];
}): ReturnType<typeof vi.fn> {
  const set = vi.fn().mockReturnThis();
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(options.target ?? [TARGET_MEMBER]),
    }),
    update: vi.fn().mockReturnValue({
      set,
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(options.updateRows ?? [TARGET_MEMBER]),
    }),
  } as unknown as ReturnType<typeof getDb>);
  return set;
}

describe("updateMemberRole", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDb({});
  });

  it("lets an owner promote a member to admin", async () => {
    const set = mockDb({ updateRows: [{ ...TARGET_MEMBER, role: "admin" }] });

    const result = await updateMemberRole({
      id: "mem_002",
      organizationId: "org_001",
      role: "admin",
    });

    expect(result.role).toBe("admin");
    expect(set).toHaveBeenCalledWith({ role: "admin" });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        actorUserId: "user_1",
        action: "member.role_changed",
        targetType: "organization_member",
        targetId: "mem_002",
      }),
    );
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateMemberRole({ id: "mem_002", organizationId: "org_001", role: "admin" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("blocks admins from changing an owner's role", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));
    mockDb({ target: [{ ...TARGET_MEMBER, id: "mem_owner", role: "owner" }] });

    await expect(
      updateMemberRole({ id: "mem_owner", organizationId: "org_001", role: "admin" }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Only owners can change the owner role",
    });
  });

  it("blocks admins from assigning the owner role", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));

    await expect(
      updateMemberRole({ id: "mem_002", organizationId: "org_001", role: "owner" }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Only owners can assign the owner role",
    });
  });

  it("lets an owner assign the owner role", async () => {
    const set = mockDb({ updateRows: [{ ...TARGET_MEMBER, role: "owner" }] });

    const result = await updateMemberRole({
      id: "mem_002",
      organizationId: "org_001",
      role: "owner",
    });

    expect(result.role).toBe("owner");
    expect(set).toHaveBeenCalledWith({ role: "owner" });
  });

  it("throws 404 when the target member does not exist", async () => {
    mockDb({ target: [] });

    await expect(
      updateMemberRole({ id: "mem_ghost", organizationId: "org_001", role: "admin" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 400 when id is missing or the role is invalid", async () => {
    await expect(
      updateMemberRole({ id: "", organizationId: "org_001", role: "admin" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(
      updateMemberRole({ id: "mem_002", organizationId: "org_001", role: "wizard" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the update matches no row", async () => {
    mockDb({ updateRows: [] });

    await expect(
      updateMemberRole({ id: "mem_002", organizationId: "org_001", role: "admin" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });
});
