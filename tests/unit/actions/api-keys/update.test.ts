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
import { updateApiKey } from "@/actions/api-keys/update";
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

const KEY_ROW = {
  id: "key_001",
  organizationId: "org_001",
  name: "Old Name",
  environment: "live",
  keyPrefix: fakeApiKeyPrefix("abc1234"),
  keyHash: "hash_abc",
  scopes: '["send"]',
  lastUsedAt: null,
  revokedAt: null,
  createdAt: "2026-09-23T00:00:00.000Z",
};

function mockUpdateChain(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const set = vi.fn().mockReturnThis();
  mockedGetDb.mockReturnValue({
    update: vi.fn().mockReturnValue({
      set,
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(rows),
    }),
  } as unknown as ReturnType<typeof getDb>);
  return set;
}

describe("updateApiKey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockUpdateChain([KEY_ROW]);
  });

  it("updates the key name", async () => {
    const set = mockUpdateChain([{ ...KEY_ROW, name: "Prod Key" }]);

    const result = await updateApiKey({
      id: "key_001",
      organizationId: "org_001",
      data: { name: "Prod Key" },
    });

    expect(result.name).toBe("Prod Key");
    expect(set).toHaveBeenCalledWith({ name: "Prod Key" });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("updates scopes as a JSON string and parses them back", async () => {
    const set = mockUpdateChain([{ ...KEY_ROW, scopes: '["send"]' }]);

    const result = await updateApiKey({
      id: "key_001",
      organizationId: "org_001",
      data: { scopes: ["send"] },
    });

    expect(result.scopes).toEqual(["send"]);
    expect(set).toHaveBeenCalledWith({ scopes: '["send"]' });
  });

  it("updates name and scopes together", async () => {
    const set = mockUpdateChain([{ ...KEY_ROW, name: "Both", scopes: '["send"]' }]);

    const result = await updateApiKey({
      id: "key_001",
      organizationId: "org_001",
      data: { name: "Both", scopes: ["send"] },
    });

    expect(result.name).toBe("Both");
    expect(result.scopes).toEqual(["send"]);
    expect(set).toHaveBeenCalledWith({ name: "Both", scopes: '["send"]' });
  });

  it("stores the send scope when the requested scope list is blank", async () => {
    const set = mockUpdateChain([{ ...KEY_ROW, scopes: '["send"]' }]);

    const result = await updateApiKey({
      id: "key_001",
      organizationId: "org_001",
      data: { scopes: [""] },
    });

    expect(result.scopes).toEqual(["send"]);
    expect(set).toHaveBeenCalledWith({ scopes: '["send"]' });
  });

  it("updates the AI and schedule scopes as a JSON string", async () => {
    const set = mockUpdateChain([
      {
        ...KEY_ROW,
        scopes: '["ai:draft","schedules:read","schedules:write"]',
      },
    ]);

    const result = await updateApiKey({
      id: "key_001",
      organizationId: "org_001",
      data: { scopes: ["ai:draft", "schedules:read", "schedules:write"] },
    });

    expect(result.scopes).toEqual(["ai:draft", "schedules:read", "schedules:write"]);
    expect(set).toHaveBeenCalledWith({
      scopes: '["ai:draft","schedules:read","schedules:write"]',
    });
  });

  it("rejects a scope the product does not implement", async () => {
    await expect(
      updateApiKey({
        id: "key_001",
        organizationId: "org_001",
        data: { scopes: ["send", "read_logs"] },
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 400 when id is missing", async () => {
    await expect(
      updateApiKey({ id: "", organizationId: "org_001", data: { name: "X" } }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("throws 400 when there are no fields to update", async () => {
    await expect(
      updateApiKey({ id: "key_001", organizationId: "org_001", data: {} }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateApiKey({ id: "key_001", organizationId: "org_001", data: { name: "X" } }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 404 when the key does not exist", async () => {
    mockUpdateChain([]);

    await expect(
      updateApiKey({ id: "key_ghost", organizationId: "org_001", data: { name: "X" } }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records an api_key.updated audit log with the changed field names only", async () => {
    mockUpdateChain([{ ...KEY_ROW, name: "Prod Key" }]);

    await updateApiKey({
      id: "key_001",
      organizationId: "org_001",
      data: { name: "Prod Key", scopes: ["send"] },
    });

    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "api_key.updated",
      targetType: "api_key",
      targetId: "key_001",
      metadata: { fields: ["name", "scopes"] },
    });
  });
});
