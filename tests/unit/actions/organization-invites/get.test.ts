import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { sha256Hex } from "@/lib/crypto";
import {
  getOrganizationInvite,
  getOrganizationInviteByToken,
} from "@/actions/organization-invites/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function defaultMembership(): Membership {
  return {
    id: "mem_001",
    organizationId: "org_001",
    userId: "user_1",
    role: "admin",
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

function mockFindChain(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const limit = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
  } as unknown as ReturnType<typeof getDb>);
  return limit;
}

function mockListChain(rows: Record<string, unknown>[]): {
  limit: ReturnType<typeof vi.fn>;
  offset: ReturnType<typeof vi.fn>;
} {
  const offset = vi.fn().mockResolvedValue(rows);
  const limit = vi.fn().mockReturnValue({ offset });
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit,
  } as unknown as ReturnType<typeof getDb>);
  return { limit, offset };
}

describe("getOrganizationInvite", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(defaultMembership());
    mockFindChain([INVITE_ROW]);
  });

  it("fetches by id, verifies the invite's organization, and never exposes token material", async () => {
    const result = await getOrganizationInvite({ id: "inv_001" });

    expect(result).toMatchObject({ id: "inv_001" });
    expect(result).not.toHaveProperty("token");
    expect(result).not.toHaveProperty("tokenHash");
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("projects the token hash out of the by-id select", async () => {
    const select = vi.fn().mockReturnThis();
    const limit = vi.fn().mockResolvedValue([INVITE_ROW]);
    mockedGetDb.mockReturnValue({
      select,
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit,
    } as unknown as ReturnType<typeof getDb>);

    await getOrganizationInvite({ id: "inv_001" });

    expect(select).toHaveBeenCalledTimes(1);
    const columns = select.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(columns).not.toHaveProperty("token");
    expect(columns).not.toHaveProperty("tokenHash");
    expect(columns).toMatchObject({
      id: expect.anything(),
      organizationId: expect.anything(),
      email: expect.anything(),
    });
  });

  it("throws 404 when the invite does not exist", async () => {
    mockFindChain([]);

    await expect(getOrganizationInvite({ id: "inv_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when neither id nor organizationId is given", async () => {
    await expect(getOrganizationInvite({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("lists invites for an organization with pagination", async () => {
    const { limit, offset } = mockListChain([
      INVITE_ROW,
      { ...INVITE_ROW, id: "inv_002", email: "second@example.com" },
    ]);

    const result = await getOrganizationInvite({
      organizationId: "org_001",
      limit: 10,
      offset: 5,
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(limit).toHaveBeenCalledWith(10);
    expect(offset).toHaveBeenCalledWith(5);
    expect(result).toHaveLength(2);
    expect(result).toEqual([
      expect.objectContaining({ id: "inv_001" }),
      expect.objectContaining({ id: "inv_002" }),
    ]);
  });
});

describe("getOrganizationInviteByToken", () => {
  const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  let STORED_TOKEN_HASH = "";

  function tokenRow(overrides: Record<string, unknown> = {}): Record<string, unknown>[] {
    return [
      {
        invite: { ...INVITE_ROW, tokenHash: STORED_TOKEN_HASH, ...overrides },
        organizationName: "Acme Corp",
      },
    ];
  }

  beforeEach(async () => {
    vi.resetAllMocks();
    STORED_TOKEN_HASH = await sha256Hex(TOKEN);
    mockFindChain(tokenRow());
  });

  it("returns the public invite with the token redacted and the org name", async () => {
    const result = await getOrganizationInviteByToken({ token: TOKEN });

    expect(result).toEqual({
      id: "inv_001",
      organizationId: "org_001",
      organizationName: "Acme Corp",
      email: "invitee@example.com",
      role: "member",
      invitedByUserId: "user_1",
      expiresAt: "2099-01-01T00:00:00.000Z",
      acceptedAt: null,
      createdAt: "2026-09-23T00:00:00.000Z",
    });
    expect(result).not.toHaveProperty("token");
  });

  it("throws 404 for missing or malformed tokens without hitting the DB", async () => {
    mockedGetDb.mockClear();
    for (const malformed of ["", "tok_ghost", "zz", "X".repeat(64)]) {
      await expect(getOrganizationInviteByToken({ token: malformed })).rejects.toMatchObject({
        statusCode: 404,
        code: "NOT_FOUND",
      });
    }
    expect(mockedGetDb).not.toHaveBeenCalled();
  });

  it("throws 404 when no invite matches the token", async () => {
    mockFindChain([]);

    await expect(getOrganizationInviteByToken({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 400 when the invite has expired", async () => {
    mockFindChain(tokenRow({ expiresAt: "2020-01-01T00:00:00.000Z" }));

    await expect(getOrganizationInviteByToken({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Invite has expired",
    });
  });

  it("throws 409 when the invite was already accepted", async () => {
    mockFindChain(tokenRow({ acceptedAt: "2026-09-01T00:00:00.000Z" }));

    await expect(getOrganizationInviteByToken({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "Invite has already been accepted",
    });
  });
});
