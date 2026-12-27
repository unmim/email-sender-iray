import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getApiKey } from "@/actions/api-keys/get";
import { fakeApiKeyPrefix } from "../../../helpers/fake-keys";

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

const KEY_ROW = {
  id: "key_001",
  organizationId: "org_001",
  name: "CI Key",
  environment: "live",
  keyPrefix: fakeApiKeyPrefix("abc1234"),
  scopes: '["send","read"]',
  lastUsedAt: null,
  revokedAt: null,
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

describe("getApiKey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(defaultMembership());
    mockFindChain([KEY_ROW]);
  });

  it("fetches by id, parses scopes, and verifies the key's organization", async () => {
    const result = await getApiKey({ id: "key_001" });

    expect(result).toMatchObject({
      id: "key_001",
      organizationId: "org_001",
      scopes: ["send", "read"],
    });
    expect("keyHash" in (result as Record<string, unknown>)).toBe(false);
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("throws 404 when the key does not exist", async () => {
    mockFindChain([]);

    await expect(getApiKey({ id: "key_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when neither id nor organizationId is given", async () => {
    await expect(getApiKey({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("lists all keys for an organization with parsed scopes", async () => {
    const where = mockListChain([
      KEY_ROW,
      { ...KEY_ROW, id: "key_002", name: "Broken", scopes: "{not-json" },
    ]);

    const result = await getApiKey({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(where).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(2);
    expect(result).toEqual([
      expect.objectContaining({ id: "key_001", scopes: ["send", "read"] }),
      expect.objectContaining({ id: "key_002", scopes: [] }),
    ]);
  });

  it("propagates authentication failures from membership verification", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("You are not a member"));

    await expect(getApiKey({ organizationId: "org_001" })).rejects.toThrow("You are not a member");
  });
});
