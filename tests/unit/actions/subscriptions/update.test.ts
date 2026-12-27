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
import { requireAdmin } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { AuthorizationError } from "@/domain/errors";
import { mockDb, type DbMock, type DbMockConfig } from "../_db-mock";
import { updateSubscription } from "@/actions/subscriptions/update";

const mockedGetDb = vi.mocked(getDb);
const mockedRequireAdmin = vi.mocked(requireAdmin);
const mockedRecordAudit = vi.mocked(recordAudit);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const UPDATED_ROW = {
  id: "sub_001",
  organizationId: "org_001",
  paddleSubscriptionId: "ps_001",
  paddleCustomerId: "pc_001",
  planId: "plan_002",
  includedVolume: 250000,
  status: "active",
  currentPeriodStart: "2026-09-01T00:00:00.000Z",
  currentPeriodEnd: "2026-10-01T00:00:00.000Z",
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-20T04:00:00.000Z",
};

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_sysadmin", email: "admin@test.com", name: "Admin", role: "admin" },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

describe("updateSubscription", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    installDb();
  });

  it("updates provided fields and records an admin correction audit entry", async () => {
    const mock = installDb({ updateRows: [UPDATED_ROW] });

    const result = await updateSubscription({
      organizationId: "org_001",
      data: { planId: "plan_002", includedVolume: 250000, status: "active" },
    });

    expect(mock.set).toHaveBeenCalledWith({
      planId: "plan_002",
      includedVolume: 250000,
      status: "active",
      updatedAt: expect.any(String),
    });
    expect(result).toEqual(UPDATED_ROW);
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_sysadmin",
      action: "admin.subscription_corrected",
      targetType: "subscription",
      targetId: "sub_001",
      metadata: { fields: ["planId", "includedVolume", "status"] },
    });
  });

  it("persists nullable billing period resets", async () => {
    installDb({ updateRows: [UPDATED_ROW] });

    await updateSubscription({
      organizationId: "org_001",
      data: { currentPeriodStart: null, currentPeriodEnd: null },
    });

    expect(mockedRecordAudit).toHaveBeenCalled();
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(
      updateSubscription({ organizationId: "", data: { planId: "plan_002" } }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedRequireAdmin).not.toHaveBeenCalled();
  });

  it("throws 403 when the caller is not a system admin — no mutation, no audit", async () => {
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));
    const mock = installDb({ updateRows: [UPDATED_ROW] });

    await expect(
      updateSubscription({
        organizationId: "org_001",
        data: { planId: "plan_002" },
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 400 when no updatable fields are supplied", async () => {
    const mock = installDb();

    await expect(updateSubscription({ organizationId: "org_001", data: {} })).rejects.toMatchObject(
      { statusCode: 400, code: "VALIDATION_ERROR" },
    );
    expect(mock.set).not.toHaveBeenCalled();
  });

  it("throws 404 when the org has no subscription row to update", async () => {
    installDb({ updateRows: [] });

    await expect(
      updateSubscription({
        organizationId: "org_001",
        data: { planId: "plan_002" },
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });
});
