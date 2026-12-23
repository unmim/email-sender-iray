import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db/db";
import {
  getAuthenticatedSession,
  verifyOrganizationMembership,
  requireAdmin,
} from "@/lib/services/auth";
import { AuthenticationError, AuthorizationError, NotFoundError } from "@/domain/errors";
import { organizationMembers } from "@/lib/db/schema";

const mockedGetSession = vi.mocked(auth.api.getSession);
const mockedGetDb = vi.mocked(getDb);

const SESSION_USER = {
  id: "user_1",
  email: "user@test.com",
  name: "Test User",
  role: "user",
};

function setSession(user: Record<string, unknown> | null): void {
  mockedGetSession.mockResolvedValue(
    (user ? { user, session: { id: "s1" } } : null) as unknown as Awaited<
      ReturnType<typeof auth.api.getSession>
    >,
  );
}

function mockMembership(rows: Record<string, unknown>[]) {
  const select = vi.fn().mockReturnValue({
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  });
  const db = { select };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, select };
}

describe("getAuthenticatedSession", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("throws AuthenticationError when no session user", async () => {
    setSession(null);
    await expect(getAuthenticatedSession()).rejects.toThrow(AuthenticationError);
    await expect(getAuthenticatedSession()).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("returns session payload when authenticated", async () => {
    setSession(SESSION_USER);
    const result = await getAuthenticatedSession();
    expect(result.user.id).toBe("user_1");
    expect(result.session).toEqual({ id: "s1" });
  });

  it("passes the request headers to the auth provider", async () => {
    const requestHeaders = new Headers({ cookie: "session=abc" });
    vi.mocked(headers).mockResolvedValueOnce(
      requestHeaders as unknown as Awaited<ReturnType<typeof headers>>,
    );
    setSession(SESSION_USER);

    await getAuthenticatedSession();

    expect(mockedGetSession).toHaveBeenCalledWith({ headers: requestHeaders });
  });
});

describe("verifyOrganizationMembership", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setSession(SESSION_USER);
  });

  it("throws NotFoundError for empty organizationId", async () => {
    await expect(verifyOrganizationMembership("")).rejects.toThrow(NotFoundError);
    await expect(verifyOrganizationMembership("")).rejects.toMatchObject({
      statusCode: 404,
      resource: "Organization",
      message: "Organization not found",
    });
  });

  it("throws AuthorizationError when user is not a member", async () => {
    mockMembership([]);
    await expect(verifyOrganizationMembership("org_1")).rejects.toThrow(AuthorizationError);
    await expect(verifyOrganizationMembership("org_1")).rejects.toThrow("not a member");
  });

  it("returns membership with attached user", async () => {
    const { select } = mockMembership([
      { id: "m1", organizationId: "org_1", userId: "user_1", role: "owner" },
    ]);

    const result = await verifyOrganizationMembership("org_1");
    expect(result.role).toBe("owner");
    expect(result.user.id).toBe("user_1");
    expect(result.organizationId).toBe("org_1");
    expect(select).toHaveBeenCalledWith({
      id: organizationMembers.id,
      organizationId: organizationMembers.organizationId,
      userId: organizationMembers.userId,
      role: organizationMembers.role,
    });
  });
});

describe("requireAdmin", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns session for admin role", async () => {
    setSession({ ...SESSION_USER, role: "admin" });
    const session = await requireAdmin();
    expect(session.user.id).toBe("user_1");
  });

  it("accepts comma-separated roles containing admin", async () => {
    setSession({ ...SESSION_USER, role: "user,admin" });
    await expect(requireAdmin()).resolves.toBeDefined();
  });

  it("trims whitespace around comma-separated roles", async () => {
    setSession({ ...SESSION_USER, role: "user, admin" });
    await expect(requireAdmin()).resolves.toBeDefined();
  });

  it("throws AuthorizationError for non-admin", async () => {
    setSession({ ...SESSION_USER, role: "user" });
    await expect(requireAdmin()).rejects.toThrow("Admin access required");
    await expect(requireAdmin()).rejects.toThrow(AuthorizationError);
  });

  it("throws when role is null", async () => {
    setSession({ ...SESSION_USER, role: null });
    await expect(requireAdmin()).rejects.toThrow(AuthorizationError);
  });

  it("throws when role is an empty string", async () => {
    setSession({ ...SESSION_USER, role: "" });
    await expect(requireAdmin()).rejects.toThrow("Admin access required");
    await expect(requireAdmin()).rejects.toThrow(AuthorizationError);
  });

  it("does not accept role names that merely contain admin", async () => {
    setSession({ ...SESSION_USER, role: "administrator" });
    await expect(requireAdmin()).rejects.toThrow(AuthorizationError);
    setSession({ ...SESSION_USER, role: "user,admin-readonly" });
    await expect(requireAdmin()).rejects.toThrow(AuthorizationError);
  });
});
