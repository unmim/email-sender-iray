import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { getAuthenticatedSession, verifyOrganizationMembership } from "@/lib/services/auth";
import { getOrganization, listOrganizations } from "@/actions/organizations/get";
import { cookies } from "next/headers";

const mockedGetDb = vi.mocked(getDb);
const mockedGetSession = vi.mocked(getAuthenticatedSession);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedCookies = vi.mocked(cookies);

function mockCurrentOrganizationCookie(value: string | null): void {
  mockedCookies.mockResolvedValue({
    get: (name: string) =>
      value !== null && name === "esiray_current_organization" ? { value } : undefined,
  } as unknown as Awaited<ReturnType<typeof cookies>>);
}

type Session = Awaited<ReturnType<typeof getAuthenticatedSession>>;

function sessionWith(userId = "user_1"): Session {
  return {
    user: { id: userId, email: "user@test.com", name: "User", role: "user" },
    session: { id: "sess_1" },
  } as unknown as Session;
}

const ORG_ROW = {
  id: "org_001",
  name: "Acme",
  slug: "acme",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const ORG_WITH_ROLE = { ...ORG_ROW, role: "owner" };

function mockFindChain(rows: Record<string, unknown>[]): void {
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  } as unknown as ReturnType<typeof getDb>);
}

function mockListChain(rows: Record<string, unknown>[]): {
  where: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
} {
  const orderBy = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ orderBy });
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where,
  } as unknown as ReturnType<typeof getDb>);
  return { where, orderBy };
}

describe("getOrganization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue({
      id: "mem_001",
      organizationId: "org_001",
      userId: "user_1",
      role: "owner",
      user: { id: "user_1", email: "owner@test.com", name: "Owner", role: "user" },
    } as unknown as Awaited<ReturnType<typeof verifyOrganizationMembership>>);
    mockFindChain([ORG_ROW]);
  });

  it("fetches by id and verifies membership against the found org", async () => {
    const result = await getOrganization({ id: "org_001" });

    expect(result).toMatchObject({ id: "org_001", name: "Acme", slug: "acme" });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("fetches by slug when id is not provided", async () => {
    const result = await getOrganization({ slug: "acme" });

    expect(result).toMatchObject({ id: "org_001" });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("accepts both id and slug together", async () => {
    const result = await getOrganization({ id: "org_001", slug: "acme" });

    expect(result).toMatchObject({ id: "org_001" });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("throws 400 when neither id nor slug is given", async () => {
    await expect(getOrganization({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the organization does not exist", async () => {
    mockFindChain([]);

    await expect(getOrganization({ id: "org_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates authentication failures from membership verification", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("You are not a member"));

    await expect(getOrganization({ id: "org_001" })).rejects.toThrow("You are not a member");
  });
});

describe("listOrganizations", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue(sessionWith("user_7"));
    mockCurrentOrganizationCookie(null);
  });

  it("returns the organizations the session user belongs to with roles", async () => {
    const { where, orderBy } = mockListChain([ORG_WITH_ROLE]);

    const result = await listOrganizations();

    expect(mockedGetSession).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenCalledTimes(1);
    expect(orderBy).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: "org_001", role: "owner" });
  });

  it("orders organizations by creation time so the active one is stable", async () => {
    const { orderBy } = mockListChain([
      { ...ORG_WITH_ROLE, id: "org_older", createdAt: "2026-01-01T00:00:00.000Z" },
      { ...ORG_WITH_ROLE, id: "org_newer", createdAt: "2026-02-01T00:00:00.000Z" },
    ]);

    const result = await listOrganizations();

    expect(orderBy).toHaveBeenCalledTimes(1);
    expect(result.map((org) => org.id)).toEqual(["org_older", "org_newer"]);
  });

  it("puts the remembered organization first so every page opens in the same one", async () => {
    mockCurrentOrganizationCookie("org_newer");
    mockListChain([
      { ...ORG_WITH_ROLE, id: "org_older", createdAt: "2026-01-01T00:00:00.000Z" },
      { ...ORG_WITH_ROLE, id: "org_newer", createdAt: "2026-02-01T00:00:00.000Z" },
    ]);

    const result = await listOrganizations();

    expect(result.map((org) => org.id)).toEqual(["org_newer", "org_older"]);
  });

  it("ignores a remembered organization the user does not belong to", async () => {
    mockCurrentOrganizationCookie("org_foreign");
    mockListChain([
      { ...ORG_WITH_ROLE, id: "org_older", createdAt: "2026-01-01T00:00:00.000Z" },
      { ...ORG_WITH_ROLE, id: "org_newer", createdAt: "2026-02-01T00:00:00.000Z" },
    ]);

    const result = await listOrganizations();

    expect(result.map((org) => org.id)).toEqual(["org_older", "org_newer"]);
  });

  it("keeps the default order when the cookie cannot be read", async () => {
    mockedCookies.mockRejectedValue(new Error("no request context"));
    mockListChain([
      { ...ORG_WITH_ROLE, id: "org_older", createdAt: "2026-01-01T00:00:00.000Z" },
      { ...ORG_WITH_ROLE, id: "org_newer", createdAt: "2026-02-01T00:00:00.000Z" },
    ]);

    const result = await listOrganizations();

    expect(result.map((org) => org.id)).toEqual(["org_older", "org_newer"]);
  });

  it("returns an empty list when the user belongs to no organization", async () => {
    mockListChain([]);

    const result = await listOrganizations();

    expect(result).toEqual([]);
  });
});
