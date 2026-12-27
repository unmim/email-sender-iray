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
import { getDomainProviderVerification } from "@/actions/domain-provider-verifications/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const DOMAIN_ROW = { organizationId: "org_001" };

const VERIFICATION_ROW = {
  id: "dpv_001",
  sendingDomainId: "sd_001",
  emailProviderId: "ep_001",
  status: "pending",
  dnsRecords: '[{"type":"TXT","host":"_esiray.example.com","value":"esiray-verify=abc"}]',
  lastCheckedAt: null,
  verifiedAt: null,
  createdAt: "2026-09-20T04:00:00.000Z",
};

describe("getDomainProviderVerification", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("fetches one verification by id with parsed dnsRecords", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]] });

    const result = await getDomainProviderVerification({ id: "dpv_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      id: "dpv_001",
      dnsRecords: [{ type: "TXT", host: "_esiray.example.com", value: "esiray-verify=abc" }],
    });
  });

  it("throws 404 before membership checks when the verification is missing", async () => {
    installDb({ selectRows: [[]] });

    await expect(getDomainProviderVerification({ id: "dpv_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the verification's domain row is gone", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], []] });

    await expect(getDomainProviderVerification({ id: "dpv_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("falls back to an empty dnsRecords array for null or invalid JSON", async () => {
    installDb({
      selectRows: [[{ ...VERIFICATION_ROW, dnsRecords: null }], [DOMAIN_ROW]],
    });

    const result = await getDomainProviderVerification({ id: "dpv_001" });

    expect(result).toMatchObject({ dnsRecords: [] });
  });

  it("throws 400 when neither id nor sendingDomainId is provided", async () => {
    await expect(getDomainProviderVerification({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });

  it("lists verifications for a sending domain after checking membership", async () => {
    installDb({
      selectRows: [[DOMAIN_ROW], [VERIFICATION_ROW, { ...VERIFICATION_ROW, id: "dpv_002" }]],
    });

    const result = await getDomainProviderVerification({
      sendingDomainId: "sd_001",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(2);
  });

  it("throws 404 for an unknown sending domain without verifying membership", async () => {
    installDb({ selectRows: [[]] });

    await expect(
      getDomainProviderVerification({ sendingDomainId: "sd_ghost" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates membership failures on single fetch", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getDomainProviderVerification({ id: "dpv_001" })).rejects.toThrow("no access");
  });

  it("propagates membership failures on list fetch", async () => {
    installDb({ selectRows: [[DOMAIN_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getDomainProviderVerification({ sendingDomainId: "sd_001" })).rejects.toThrow(
      "no access",
    );
  });
});
