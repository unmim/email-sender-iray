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
import { createApiKey } from "@/actions/api-keys/create";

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

function mockInsert(rows?: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const values = vi.fn((row: Record<string, unknown>) => ({
    returning: vi.fn().mockResolvedValue(
      rows ?? [
        {
          id: "key_001",
          organizationId: row.organizationId,
          name: row.name,
          environment: "live",
          keyPrefix: row.keyPrefix,
          keyHash: row.keyHash,
          scopes: row.scopes,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: "2026-09-23T00:00:00.000Z",
        },
      ],
    ),
  }));
  mockedGetDb.mockReturnValue({
    insert: vi.fn().mockReturnValue({ values }),
  } as unknown as ReturnType<typeof getDb>);
  return values;
}

describe("createApiKey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockInsert();
  });

  it("generates a live key, hashes it, and returns it once", async () => {
    const values = mockInsert();

    const result = await createApiKey({
      organizationId: "org_001",
      name: "  Dashboard Key ",
    });

    expect(result.key).toMatch(/^sk_live_[0-9a-f]{48}$/);
    expect(result.keyPrefix).toBe(result.key.slice(0, 15));
    expect(result.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.id).toBe("key_001");
    expect(result.environment).toBe("live");
    expect(result.revokedAt).toBeNull();
    expect(result.scopes).toEqual(["send"]);
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        name: "Dashboard Key",
        scopes: '["send"]',
        keyPrefix: expect.any(String),
        keyHash: expect.any(String),
      }),
    );
  });

  it("persists the send scope and parses it back on return", async () => {
    const values = mockInsert();

    const result = await createApiKey({
      organizationId: "org_001",
      name: "CI Key",
      scopes: ["send"],
    });

    expect(result.scopes).toEqual(["send"]);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ scopes: '["send"]' }));
  });

  it("stores the send scope when the requested scope list is blank", async () => {
    const values = mockInsert();

    const result = await createApiKey({
      organizationId: "org_001",
      name: "CI Key",
      scopes: ["", "   "],
    });

    expect(result.scopes).toEqual(["send"]);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ scopes: '["send"]' }));
  });

  it("trims and deduplicates the requested scopes", async () => {
    const values = mockInsert();

    const result = await createApiKey({
      organizationId: "org_001",
      name: "CI Key",
      scopes: [" send ", "send"],
    });

    expect(result.scopes).toEqual(["send"]);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ scopes: '["send"]' }));
  });

  it("stores the AI and schedule scopes when requested", async () => {
    const values = mockInsert();

    const result = await createApiKey({
      organizationId: "org_001",
      name: "Automation Key",
      scopes: ["ai:draft", "schedules:read", "schedules:write"],
    });

    expect(result.scopes).toEqual(["ai:draft", "schedules:read", "schedules:write"]);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        scopes: '["ai:draft","schedules:read","schedules:write"]',
      }),
    );
  });

  it("rejects a scope the product does not implement", async () => {
    mockInsert();

    await expect(
      createApiKey({
        organizationId: "org_001",
        name: "CI Key",
        scopes: ["send", "read_logs"],
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(createApiKey({ organizationId: "org_001", name: "Key" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records an api_key.created audit log with the key prefix only", async () => {
    await createApiKey({ organizationId: "org_001", name: "CI Key" });

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "api_key.created",
      targetType: "api_key",
      targetId: "key_001",
      metadata: { name: "CI Key", keyPrefix: expect.any(String) },
    });
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(createApiKey({ organizationId: "", name: "Key" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when name is missing or blank", async () => {
    await expect(createApiKey({ organizationId: "org_001", name: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createApiKey({ organizationId: "org_001", name: "   " })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("throws 500 when the insert returns no row", async () => {
    mockInsert([]);

    await expect(createApiKey({ organizationId: "org_001", name: "Key" })).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
    });
  });
});
