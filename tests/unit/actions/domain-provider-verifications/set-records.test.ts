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
import { AuthorizationError } from "@/domain/errors";
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { setDomainProviderVerificationRecords } from "@/actions/domain-provider-verifications/set-records";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

const VERIFICATION_ROW = {
  id: "dpv_001",
  sendingDomainId: "sd_001",
  emailProviderId: "ep_001",
  status: "pending",
  dnsRecords: "[]",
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

describe("setDomainProviderVerificationRecords", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("throws 400 when the verification id is missing", async () => {
    await expect(
      setDomainProviderVerificationRecords({ id: "", records: [] }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("throws 400 when no record is supplied", async () => {
    await expect(
      setDomainProviderVerificationRecords({ id: "dpv_001", records: [] }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the verification does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(
      setDomainProviderVerificationRecords({
        id: "dpv_001",
        records: [{ type: "TXT", name: "example.com", value: "v=spf1" }],
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 404 when the caller has no access to the organization", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError("no access"));

    await expect(
      setDomainProviderVerificationRecords({
        id: "dpv_001",
        records: [{ type: "TXT", name: "example.com", value: "v=spf1" }],
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 403 when the caller is not an admin", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]] });
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      setDomainProviderVerificationRecords({
        id: "dpv_001",
        records: [{ type: "TXT", name: "example.com", value: "v=spf1" }],
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when a record is invalid", async () => {
    installDb({ selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]] });

    await expect(
      setDomainProviderVerificationRecords({
        id: "dpv_001",
        records: [{ type: "MX", name: "example.com", value: "mail.example.com" }],
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("stores the validated records and resets the verification state", async () => {
    const mock = installDb({
      selectRows: [[VERIFICATION_ROW], [DOMAIN_ROW]],
      updateRows: [{ ...VERIFICATION_ROW, status: "pending" }],
    });

    const result = await setDomainProviderVerificationRecords({
      id: "dpv_001",
      records: [
        { type: "txt", name: " Example.COM. ", value: " v=spf1 " },
        { type: "CNAME", name: "k1._domainkey.example.com", value: "target.example.net" },
      ],
    });

    expect(mock.set).toHaveBeenCalledWith({
      dnsRecords: JSON.stringify([
        { type: "TXT", name: "example.com", value: "v=spf1" },
        { type: "CNAME", name: "k1._domainkey.example.com", value: "target.example.net" },
      ]),
      status: "pending",
      lastCheckedAt: null,
      verifiedAt: null,
    });
    expect(result.dnsRecords).toEqual([
      { type: "TXT", name: "example.com", value: "v=spf1" },
      { type: "CNAME", name: "k1._domainkey.example.com", value: "target.example.net" },
    ]);
    expect(result.status).toBe("pending");
  });
});
