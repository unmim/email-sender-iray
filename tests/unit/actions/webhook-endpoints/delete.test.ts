import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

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
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { deleteWebhookEndpoint } from "@/actions/webhook-endpoints/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const ENDPOINT_ROW = {
  id: "wh_001",
  organizationId: "org_001",
  url: "https://hooks.example.com/esiray",
  secret: "a".repeat(64),
  subscribedEvents: "[]",
  isActive: true,
  createdAt: "2026-09-20T04:00:00.000Z",
};

describe("deleteWebhookEndpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("deletes the endpoint and returns only its id (never the secret)", async () => {
    installDb({ deleteRows: [ENDPOINT_ROW] });

    const result = await deleteWebhookEndpoint({
      id: "wh_001",
      organizationId: "org_001",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual({ id: "wh_001" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(
      deleteWebhookEndpoint({ id: "", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      deleteWebhookEndpoint({ id: "wh_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("allows admins to delete webhook endpoints", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));
    installDb({ deleteRows: [ENDPOINT_ROW] });

    const result = await deleteWebhookEndpoint({
      id: "wh_001",
      organizationId: "org_001",
    });

    expect(result).toEqual({ id: "wh_001" });
  });

  it("throws 404 when no endpoint was deleted", async () => {
    installDb({ deleteRows: [] });

    await expect(
      deleteWebhookEndpoint({ id: "wh_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(
      deleteWebhookEndpoint({ id: "wh_001", organizationId: "org_001" }),
    ).rejects.toThrow("no access");
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a webhook_endpoint.deleted audit log after delete", async () => {
    installDb({ deleteRows: [ENDPOINT_ROW] });

    await deleteWebhookEndpoint({ id: "wh_001", organizationId: "org_001" });

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        action: "webhook_endpoint.deleted",
        targetType: "webhook_endpoint",
        targetId: "wh_001",
      }),
    );
  });

  it("propagates raw database delete errors", async () => {
    const failure = new Error("D1_ERROR: database is locked");
    installDb({ deleteRows: [], deleteError: failure });

    await expect(deleteWebhookEndpoint({ id: "wh_001", organizationId: "org_001" })).rejects.toBe(
      failure,
    );
  });
});
