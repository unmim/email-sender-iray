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
import { revokeOrganizationInvite } from "@/actions/organization-invites/delete";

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

const INVITE_ROW = {
  id: "inv_001",
  organizationId: "org_001",
  email: "invitee@example.com",
  role: "member",
  invitedByUserId: "user_1",
  expiresAt: "2099-01-01T00:00:00.000Z",
  acceptedAt: null,
  createdAt: "2026-09-23T00:00:00.000Z",
};

function mockDeleteChain(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const returning = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    delete: vi.fn().mockReturnValue({ where: vi.fn().mockReturnThis(), returning }),
  } as unknown as ReturnType<typeof getDb>);
  return returning;
}

describe("revokeOrganizationInvite", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDeleteChain([INVITE_ROW]);
  });

  it("deletes the invite and returns it", async () => {
    const returning = mockDeleteChain([INVITE_ROW]);

    const result = await revokeOrganizationInvite({
      id: "inv_001",
      organizationId: "org_001",
    });

    expect(result).toEqual(INVITE_ROW);
    expect(returning).toHaveBeenCalledTimes(1);
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        actorUserId: "user_1",
        action: "invite.revoked",
        targetType: "organization_invite",
        targetId: "inv_001",
      }),
    );
  });

  it("allows admins to revoke invites", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));

    const result = await revokeOrganizationInvite({
      id: "inv_001",
      organizationId: "org_001",
    });

    expect(result).toEqual(INVITE_ROW);
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      revokeOrganizationInvite({ id: "inv_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(
      revokeOrganizationInvite({ id: "", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the invite does not exist", async () => {
    mockDeleteChain([]);

    await expect(
      revokeOrganizationInvite({ id: "inv_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });
});
