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
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { getProviderHealth } from "@/actions/provider-health/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const HEALTH_ROW = {
  id: "ph_001",
  emailProviderId: "ep_001",
  status: "degraded",
  consecutiveFailures: 3,
  lastFailureAt: "2026-09-20T04:00:00.000Z",
  lastSuccessAt: null,
  circuitOpenUntil: null,
  updatedAt: "2026-09-20T04:00:00.000Z",
};

const PROVIDER_ROW = { organizationId: "org_001" };

describe("getProviderHealth", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("returns health after verifying membership of the provider org", async () => {
    installDb({ selectRows: [[HEALTH_ROW], [PROVIDER_ROW]] });

    const result = await getProviderHealth({ emailProviderId: "ep_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(HEALTH_ROW);
  });

  it("throws 400 when emailProviderId is missing", async () => {
    await expect(getProviderHealth({ emailProviderId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when no health row exists for the provider", async () => {
    installDb({ selectRows: [[]] });

    await expect(getProviderHealth({ emailProviderId: "ep_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the provider row is gone", async () => {
    installDb({ selectRows: [[HEALTH_ROW], []] });

    await expect(getProviderHealth({ emailProviderId: "ep_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates membership failures", async () => {
    installDb({ selectRows: [[HEALTH_ROW], [PROVIDER_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getProviderHealth({ emailProviderId: "ep_001" })).rejects.toThrow("no access");
  });

  it("allows plain members to read health", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    installDb({ selectRows: [[HEALTH_ROW], [PROVIDER_ROW]] });

    const result = await getProviderHealth({ emailProviderId: "ep_001" });

    expect(result).toEqual(HEALTH_ROW);
  });
});
