import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { mockDb, membershipWithRole, argsFor, type DbMock, type DbMockConfig } from "../_db-mock";
import { getUsageLedger } from "@/actions/usage-ledger/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const LEDGER_ROWS = [
  {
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
  },
  {
    id: "ul_002",
    organizationId: "org_001",
    periodStart: "2026-08-01T00:00:00.000Z",
    periodEnd: "2026-09-01T00:00:00.000Z",
    emailsSent: 100,
    totalCostMicros: "40000",
    planIncludedVolume: 1000,
    overageCount: 0,
    overageChargedAt: null,
    paddleTransactionId: null,
    createdAt: "2026-08-20T04:00:00.000Z",
    updatedAt: "2026-08-20T04:00:00.000Z",
  },
];

describe("getUsageLedger", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("returns all ledger entries for the organization", async () => {
    installDb({ selectRows: [LEDGER_ROWS] });

    const result = await getUsageLedger({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(2);
    expect(result[0]?.id).toBe("ul_001");
    expect(result[1]?.periodStart).toBe("2026-08-01T00:00:00.000Z");
  });

  it("applies the periodStart filter when given", async () => {
    const mock = installDb({ selectRows: [[LEDGER_ROWS[0] ?? {}]] });

    const result = await getUsageLedger({
      organizationId: "org_001",
      periodStart: "2026-09-01T00:00:00.000Z",
    });

    expect(result).toHaveLength(1);
    expect(argsFor(mock.history, "where")).toHaveLength(1);
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("returns an empty list when nothing matches", async () => {
    installDb({ selectRows: [[]] });

    const result = await getUsageLedger({ organizationId: "org_001" });

    expect(result).toEqual([]);
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(getUsageLedger({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getUsageLedger({ organizationId: "org_forbidden" })).rejects.toThrow("no access");
  });
});
