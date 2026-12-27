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
import { revokeApiKey } from "@/actions/api-keys/revoke";
import { fakeApiKeyPrefix } from "../../../helpers/fake-keys";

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

const ACTIVE_KEY = {
  id: "key_001",
  organizationId: "org_001",
  name: "CI Key",
  environment: "live",
  keyPrefix: fakeApiKeyPrefix("abc1234"),
  keyHash: "hash_abc",
  scopes: '["send"]',
  lastUsedAt: null,
  revokedAt: null,
  createdAt: "2026-09-23T00:00:00.000Z",
};

function mockDb(options: {
  existing: Record<string, unknown>[];
  updateRows: Record<string, unknown>[];
}): ReturnType<typeof vi.fn> {
  const set = vi.fn().mockReturnThis();
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(options.existing),
    }),
    update: vi.fn().mockReturnValue({
      set,
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(options.updateRows),
    }),
  } as unknown as ReturnType<typeof getDb>);
  return set;
}

describe("revokeApiKey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDb({ existing: [ACTIVE_KEY], updateRows: [] });
  });

  it("stamps revokedAt on an active key and returns it", async () => {
    const revokedRow = {
      ...ACTIVE_KEY,
      revokedAt: "2026-09-23T12:00:00.000Z",
    };
    const set = mockDb({ existing: [ACTIVE_KEY], updateRows: [revokedRow] });

    const result = await revokeApiKey({ id: "key_001", organizationId: "org_001" });

    expect(result.revokedAt).toBe("2026-09-23T12:00:00.000Z");
    expect(result.scopes).toEqual(["send"]);
    expect(set).toHaveBeenCalledWith({ revokedAt: expect.any(String) });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "api_key.revoked",
      targetType: "api_key",
      targetId: "key_001",
      metadata: { name: "CI Key" },
    });
  });

  it("does not record an audit log when the key is already revoked", async () => {
    mockDb({
      existing: [{ ...ACTIVE_KEY, revokedAt: "2026-09-01T00:00:00.000Z" }],
      updateRows: [],
    });

    await expect(revokeApiKey({ id: "key_001", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "API key is already revoked",
    });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 404 when the key does not exist", async () => {
    mockDb({ existing: [], updateRows: [] });

    await expect(
      revokeApiKey({ id: "key_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(revokeApiKey({ id: "", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(revokeApiKey({ id: "key_001", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
  });

  it("throws 500 when the update returns no row", async () => {
    mockDb({ existing: [ACTIVE_KEY], updateRows: [] });

    await expect(revokeApiKey({ id: "key_001", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
    });
  });
});
