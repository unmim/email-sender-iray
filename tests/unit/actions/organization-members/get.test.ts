import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getMember } from "@/actions/organization-members/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function defaultMembership(): Membership {
  return {
    id: "mem_001",
    organizationId: "org_001",
    userId: "user_1",
    role: "owner",
    user: { id: "user_1", email: "owner@test.com", name: "Owner", role: "user" },
  } as unknown as Membership;
}

const MEMBER_ROW = {
  id: "mem_002",
  organizationId: "org_001",
  userId: "user_2",
  role: "member",
  createdAt: "2026-09-23T00:00:00.000Z",
};

function mockFindChain(rows: Record<string, unknown>[]): void {
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  } as unknown as ReturnType<typeof getDb>);
}

function mockListChain(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const where = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where,
  } as unknown as ReturnType<typeof getDb>);
  return where;
}

describe("getMember", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(defaultMembership());
    mockFindChain([MEMBER_ROW]);
  });

  it("fetches by id and verifies the member's organization", async () => {
    const result = await getMember({ id: "mem_002" });

    expect(result).toMatchObject({
      id: "mem_002",
      organizationId: "org_001",
      userId: "user_2",
      role: "member",
    });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("throws 404 when the member does not exist", async () => {
    mockFindChain([]);

    await expect(getMember({ id: "mem_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when neither id nor organizationId is given", async () => {
    await expect(getMember({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("lists all members of an organization", async () => {
    const where = mockListChain([
      MEMBER_ROW,
      { ...MEMBER_ROW, id: "mem_003", userId: "user_3", role: "admin" },
    ]);

    const result = await getMember({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(where).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(2);
    expect(result).toEqual([
      expect.objectContaining({ id: "mem_002", role: "member" }),
      expect.objectContaining({ id: "mem_003", role: "admin" }),
    ]);
  });

  it("propagates authentication failures from membership verification", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("You are not a member"));

    await expect(getMember({ organizationId: "org_001" })).rejects.toThrow("You are not a member");
  });
});
