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
import { createUsageLedger } from "@/actions/usage-ledger/create";

const mockedGetDb = vi.mocked(getDb);
const mockedRequireAdmin = vi.mocked(requireAdmin);
const mockedRecordAudit = vi.mocked(recordAudit);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const CREATED_ROW = {
  id: "ul_001",
  organizationId: "org_001",
  periodStart: "2026-09-01T00:00:00.000Z",
  periodEnd: "2026-10-01T00:00:00.000Z",
  emailsSent: 42,
  totalCostMicros: "16800",
  planIncludedVolume: 1000,
  overageCount: 0,
  overageChargedAt: null,
  paddleTransactionId: null,
  createdAt: "2026-09-20T04:00:00.000Z",
  updatedAt: "2026-09-20T04:00:00.000Z",
};

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_sysadmin", email: "admin@test.com", name: "Admin", role: "admin" },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

describe("createUsageLedger", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    installDb();
  });

  it("creates an entry with zeroed defaults and records an admin audit entry", async () => {
    const mock = installDb({
      selectRows: [[]],
      insertRows: [CREATED_ROW],
    });

    const result = await createUsageLedger({
      organizationId: "org_001",
      periodStart: "2026-09-01T00:00:00.000Z",
      periodEnd: "2026-10-01T00:00:00.000Z",
    });

    expect(mock.values).toHaveBeenCalledWith({
      organizationId: "org_001",
      periodStart: "2026-09-01T00:00:00.000Z",
      periodEnd: "2026-10-01T00:00:00.000Z",
      emailsSent: 0,
      totalCostMicros: "0",
      planIncludedVolume: 0,
      overageCount: 0,
    });
    expect(result).toEqual(CREATED_ROW);
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_sysadmin",
      action: "admin.usage_ledger_created",
      targetType: "usage_ledger",
      targetId: "ul_001",
      metadata: { periodStart: "2026-09-01T00:00:00.000Z", emailsSent: 0 },
    });
  });

  it("persists provided usage values", async () => {
    const mock = installDb({
      selectRows: [[]],
      insertRows: [CREATED_ROW],
    });

    await createUsageLedger({
      organizationId: "org_001",
      periodStart: "2026-09-01T00:00:00.000Z",
      periodEnd: "2026-10-01T00:00:00.000Z",
      emailsSent: 42,
      totalCostMicros: "16800",
      planIncludedVolume: 1000,
      overageCount: 0,
    });

    expect(mock.values).toHaveBeenCalledWith(
      expect.objectContaining({
        emailsSent: 42,
        totalCostMicros: "16800",
        planIncludedVolume: 1000,
      }),
    );
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(
      createUsageLedger({
        organizationId: "",
        periodStart: "2026-09-01T00:00:00.000Z",
        periodEnd: "2026-10-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedRequireAdmin).not.toHaveBeenCalled();
  });

  it("throws 400 when periodStart is missing", async () => {
    await expect(
      createUsageLedger({
        organizationId: "org_001",
        periodStart: "",
        periodEnd: "2026-10-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedRequireAdmin).not.toHaveBeenCalled();
  });

  it("throws 400 when periodEnd is missing", async () => {
    await expect(
      createUsageLedger({
        organizationId: "org_001",
        periodStart: "2026-09-01T00:00:00.000Z",
        periodEnd: "",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedRequireAdmin).not.toHaveBeenCalled();
  });

  it("throws 403 when the caller is not a system admin — no insert, no audit", async () => {
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));
    const mock = installDb({ selectRows: [[]], insertRows: [CREATED_ROW] });

    await expect(
      createUsageLedger({
        organizationId: "org_001",
        periodStart: "2026-09-01T00:00:00.000Z",
        periodEnd: "2026-10-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mock.values).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 409 when the period already has an entry", async () => {
    installDb({ selectRows: [[{ id: "ul_existing" }]] });

    await expect(
      createUsageLedger({
        organizationId: "org_001",
        periodStart: "2026-09-01T00:00:00.000Z",
        periodEnd: "2026-10-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT" });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 500 when the insert returns no row", async () => {
    installDb({ selectRows: [[]], insertRows: [] });

    await expect(
      createUsageLedger({
        organizationId: "org_001",
        periodStart: "2026-09-01T00:00:00.000Z",
        periodEnd: "2026-10-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR" });
  });
});
