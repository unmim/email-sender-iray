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
import { updateUsageLedger } from "@/actions/usage-ledger/update";

const mockedGetDb = vi.mocked(getDb);
const mockedRequireAdmin = vi.mocked(requireAdmin);
const mockedRecordAudit = vi.mocked(recordAudit);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const EXISTING_ROW = { organizationId: "org_001" };

const UPDATED_ROW = {
  id: "ul_001",
  organizationId: "org_001",
  periodStart: "2026-09-01T00:00:00.000Z",
  periodEnd: "2026-10-01T00:00:00.000Z",
  emailsSent: 100,
  totalCostMicros: "40000",
  planIncludedVolume: 1000,
  overageCount: 0,
  overageChargedAt: null,
  paddleTransactionId: "pt_001",
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-20T04:00:00.000Z",
};

function installUpdated(): DbMock {
  return installDb({
    selectRows: [[EXISTING_ROW]],
    updateRows: [UPDATED_ROW],
  });
}

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_sysadmin", email: "admin@test.com", name: "Admin", role: "admin" },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

describe("updateUsageLedger", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    installDb();
  });

  it("updates provided fields and records an admin correction audit entry", async () => {
    const mock = installUpdated();

    const result = await updateUsageLedger({
      id: "ul_001",
      data: { emailsSent: 100, totalCostMicros: "40000" },
    });

    expect(mock.set).toHaveBeenCalledWith({
      emailsSent: 100,
      totalCostMicros: "40000",
      updatedAt: expect.any(String),
    });
    expect(result).toEqual(UPDATED_ROW);
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_sysadmin",
      action: "admin.usage_ledger_corrected",
      targetType: "usage_ledger",
      targetId: "ul_001",
      metadata: { fields: ["emailsSent", "totalCostMicros"] },
    });
  });

  it("persists the overage position of the next send", async () => {
    const mock = installUpdated();

    await updateUsageLedger({
      id: "ul_001",
      data: {
        overageCount: 12,
      },
    });

    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({
        overageCount: 12,
      }),
    );
  });

  it("throws 400 when id is missing", async () => {
    await expect(updateUsageLedger({ id: "", data: { emailsSent: 1 } })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedRequireAdmin).not.toHaveBeenCalled();
  });

  it("throws 404 when the entry does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(
      updateUsageLedger({ id: "ul_ghost", data: { emailsSent: 1 } }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 403 when the caller is not a system admin — no mutation, no audit", async () => {
    installDb({ selectRows: [[EXISTING_ROW]] });
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));
    const mock = installDb({ selectRows: [[EXISTING_ROW]], updateRows: [UPDATED_ROW] });

    await expect(
      updateUsageLedger({ id: "ul_001", data: { emailsSent: 1 } }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 400 when no updatable fields are supplied", async () => {
    const mock = installDb({ selectRows: [[EXISTING_ROW]] });

    await expect(updateUsageLedger({ id: "ul_001", data: {} })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mock.set).not.toHaveBeenCalled();
  });

  it("throws 404 when the update affects no row", async () => {
    installDb({ selectRows: [[EXISTING_ROW]], updateRows: [] });

    await expect(
      updateUsageLedger({ id: "ul_001", data: { emailsSent: 1 } }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });
});
