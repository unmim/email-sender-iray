import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/domain-verification/check", () => ({
  checkDomainDnsRecords: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { checkDomainDnsRecords } from "@/lib/domain-verification/check";
import { AuthorizationError } from "@/domain/errors";
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { checkDomainProviderVerification } from "@/actions/domain-provider-verifications/check";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedCheck = vi.mocked(checkDomainDnsRecords);

const VERIFICATION_ROW = {
  id: "dpv_001",
  sendingDomainId: "sd_001",
  emailProviderId: "ep_001",
  status: "pending",
  dnsRecords: JSON.stringify([{ type: "TXT", name: "example.com", value: "v=spf1" }]),
  lastCheckedAt: null,
  verifiedAt: null,
  createdAt: "2026-11-15T10:00:00.000Z",
};

const DOMAIN_ROW = { organizationId: "org_001" };

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

describe("checkDomainProviderVerification", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedCheck.mockResolvedValue({
      status: "verified",
      records: [
        {
          type: "TXT",
          name: "example.com",
          expected: "v=spf1",
          found: ["v=spf1"],
          state: "matched",
        },
      ],
      checkedAt: "2026-11-15T11:00:00.000Z",
      resolverError: false,
    });
    installDb();
  });

  it("throws 400 when the verification id is missing", async () => {
    await expect(checkDomainProviderVerification({ id: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedCheck).not.toHaveBeenCalled();
  });

  it("throws 404 when the verification does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(checkDomainProviderVerification({ id: "dpv_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 404 when the sending domain does not exist any more", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], []] });

    await expect(checkDomainProviderVerification({ id: "dpv_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 404 when the caller has no access to the organization", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError("no access"));

    await expect(checkDomainProviderVerification({ id: "dpv_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 403 when the caller is not an admin", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]] });
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(checkDomainProviderVerification({ id: "dpv_001" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
  });

  it("checks the stored records and marks the domain as verified", async () => {
    const mock = installDb({
      selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]],
      updateRows: [
        { ...VERIFICATION_ROW, status: "verified", verifiedAt: "2026-11-15T11:00:00.000Z" },
      ],
    });

    const result = await checkDomainProviderVerification({ id: "dpv_001" });

    expect(mockedCheck).toHaveBeenCalledWith([
      { type: "TXT", name: "example.com", value: "v=spf1" },
    ]);
    expect(result.verification.status).toBe("verified");
    expect(result.result.status).toBe("verified");
    expect(mock.set).toHaveBeenCalledWith({
      lastCheckedAt: "2026-11-15T11:00:00.000Z",
      status: "verified",
      verifiedAt: "2026-11-15T11:00:00.000Z",
    });
  });

  it("keeps the status when the resolver could not be reached", async () => {
    const mock = installDb({
      selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]],
      updateRows: [{ ...VERIFICATION_ROW, lastCheckedAt: "2026-11-15T11:00:00.000Z" }],
    });
    mockedCheck.mockResolvedValue({
      status: "pending",
      records: [],
      checkedAt: "2026-11-15T11:00:00.000Z",
      resolverError: true,
    });

    const result = await checkDomainProviderVerification({ id: "dpv_001" });

    expect(result.verification.status).toBe("pending");
    expect(result.result.resolverError).toBe(true);
    expect(mock.set).toHaveBeenCalledWith({
      lastCheckedAt: "2026-11-15T11:00:00.000Z",
    });
  });

  it("clears the verified timestamp when the records no longer match", async () => {
    const mock = installDb({
      selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]],
      updateRows: [{ ...VERIFICATION_ROW, status: "failed" }],
    });
    mockedCheck.mockResolvedValue({
      status: "failed",
      records: [],
      checkedAt: "2026-11-15T11:00:00.000Z",
      resolverError: false,
    });

    const result = await checkDomainProviderVerification({ id: "dpv_001" });

    expect(result.verification.status).toBe("failed");
    expect(mock.set).toHaveBeenCalledWith({
      lastCheckedAt: "2026-11-15T11:00:00.000Z",
      status: "failed",
      verifiedAt: null,
    });
  });
});
