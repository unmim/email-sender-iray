import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { deleteOrganization } from "@/actions/organizations/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string, userRole = "user"): Membership {
  return {
    id: "mem_001",
    organizationId: "org_001",
    userId: "user_1",
    role,
    user: { id: "user_1", email: "member@test.com", name: "Member", role: userRole },
  } as unknown as Membership;
}

const ORG_ROW = {
  id: "org_001",
  name: "Acme",
  slug: "acme",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function mockDeleteChain(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const returning = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    delete: vi.fn().mockReturnValue({ where: vi.fn().mockReturnThis(), returning }),
  } as unknown as ReturnType<typeof getDb>);
  return returning;
}

describe("deleteOrganization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDeleteChain([ORG_ROW]);
  });

  it("deletes the organization when the caller is the owner", async () => {
    const returning = mockDeleteChain([ORG_ROW]);

    const result = await deleteOrganization({ id: "org_001" });

    expect(result).toEqual(ORG_ROW);
    expect(returning).toHaveBeenCalledTimes(1);
  });

  it("allows a system admin who is not the owner to delete", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member", "admin"));

    const result = await deleteOrganization({ id: "org_001" });

    expect(result).toEqual(ORG_ROW);
  });

  it("rejects organization admins who are not owners and not system admins", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin", "user"));

    await expect(deleteOrganization({ id: "org_001" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Only the organization owner or a system admin can delete it",
    });
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member", "user"));

    await expect(deleteOrganization({ id: "org_001" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
  });

  it("throws 400 when id is missing", async () => {
    await expect(deleteOrganization({ id: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "id is required",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when no row was deleted", async () => {
    mockDeleteChain([]);

    await expect(deleteOrganization({ id: "org_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Organization not found",
    });
  });
});
