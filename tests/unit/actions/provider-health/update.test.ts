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
import { updateProviderHealth } from "@/actions/provider-health/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const PROVIDER_ROW = { organizationId: "org_001" };

const UPDATED_ROW = {
  id: "ph_001",
  emailProviderId: "ep_001",
  status: "down",
  consecutiveFailures: 5,
  lastFailureAt: "2026-09-20T04:00:00.000Z",
  lastSuccessAt: null,
  circuitOpenUntil: "2026-09-20T04:30:00.000Z",
  updatedAt: "2026-09-20T04:00:00.000Z",
};

function installUpdated(): DbMock {
  return installDb({
    selectRows: [[PROVIDER_ROW]],
    updateRows: [UPDATED_ROW],
  });
}

describe("updateProviderHealth", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("updates provided fields plus a fresh updatedAt", async () => {
    const mock = installUpdated();

    const result = await updateProviderHealth({
      emailProviderId: "ep_001",
      status: "down",
      consecutiveFailures: 5,
      circuitOpenUntil: "2026-09-20T04:30:00.000Z",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mock.set).toHaveBeenCalledWith({
      status: "down",
      consecutiveFailures: 5,
      circuitOpenUntil: "2026-09-20T04:30:00.000Z",
      updatedAt: expect.any(String),
    });
    expect(result).toEqual(UPDATED_ROW);
  });

  it("supports nullable recovery timestamps", async () => {
    const mock = installUpdated();

    await updateProviderHealth({
      emailProviderId: "ep_001",
      status: "healthy",
      consecutiveFailures: 0,
      lastFailureAt: null,
      lastSuccessAt: "2026-09-20T04:05:00.000Z",
      circuitOpenUntil: null,
    });

    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "healthy",
        consecutiveFailures: 0,
        lastFailureAt: null,
        lastSuccessAt: "2026-09-20T04:05:00.000Z",
        circuitOpenUntil: null,
      }),
    );
  });

  it("throws 400 when emailProviderId is missing", async () => {
    await expect(
      updateProviderHealth({ emailProviderId: "", status: "healthy" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the provider does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(
      updateProviderHealth({ emailProviderId: "ep_ghost", status: "healthy" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when no updatable fields are supplied", async () => {
    const mock = installDb({ selectRows: [[PROVIDER_ROW]] });

    await expect(updateProviderHealth({ emailProviderId: "ep_001" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mock.set).not.toHaveBeenCalled();
  });

  it("throws 404 when the update affects no row", async () => {
    installDb({ selectRows: [[PROVIDER_ROW]], updateRows: [] });

    await expect(
      updateProviderHealth({ emailProviderId: "ep_001", status: "healthy" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("propagates membership failures", async () => {
    installDb({ selectRows: [[PROVIDER_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(
      updateProviderHealth({ emailProviderId: "ep_001", status: "healthy" }),
    ).rejects.toThrow("no access");
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    installUpdated();

    await expect(
      updateProviderHealth({ emailProviderId: "ep_001", status: "healthy" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });
});
