import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/providers", () => ({
  getAdapter: vi.fn(),
}));

vi.mock("@/lib/provider-credentials", () => ({
  decryptCredentials: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getAdapter } from "@/lib/providers";
import { decryptCredentials } from "@/lib/provider-credentials";
import { AuthorizationError } from "@/domain/errors";
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { startDomainProviderVerification } from "@/actions/domain-provider-verifications/start";
import { fakeResendApiKey } from "../../../helpers/fake-keys";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedGetAdapter = vi.mocked(getAdapter);
const mockedDecrypt = vi.mocked(decryptCredentials);

const DOMAIN_ROW = {
  id: "sd_001",
  domain: "example.com",
  organizationId: "org_001",
};

const PROVIDER_ROW = {
  id: "ep_001",
  organizationId: "org_001",
  encryptedCredentials: "encrypted-credentials",
  catalogSlug: "resend",
};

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

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

describe("startDomainProviderVerification", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedDecrypt.mockResolvedValue({ api_key: fakeResendApiKey("verification") });
    mockedGetAdapter.mockReturnValue(null);
    installDb();
  });

  it("throws 400 when the sending domain id is missing", async () => {
    await expect(
      startDomainProviderVerification({ sendingDomainId: "", emailProviderId: "ep_001" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when the provider id is missing", async () => {
    await expect(
      startDomainProviderVerification({ sendingDomainId: "sd_001", emailProviderId: "" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("throws 404 when the sending domain does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(
      startDomainProviderVerification({ sendingDomainId: "sd_001", emailProviderId: "ep_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 404 when the caller has no access to the organization", async () => {
    installDb({ selectRows: [[DOMAIN_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError("no access"));

    await expect(
      startDomainProviderVerification({ sendingDomainId: "sd_001", emailProviderId: "ep_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 403 when the caller is not an admin", async () => {
    installDb({ selectRows: [[DOMAIN_ROW]] });
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      startDomainProviderVerification({ sendingDomainId: "sd_001", emailProviderId: "ep_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 404 when the provider belongs to another organization", async () => {
    installDb({
      selectRows: [[DOMAIN_ROW], [{ ...PROVIDER_ROW, organizationId: "org_other" }]],
    });

    await expect(
      startDomainProviderVerification({ sendingDomainId: "sd_001", emailProviderId: "ep_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("stores the records the provider reports", async () => {
    installDb({
      selectRows: [[DOMAIN_ROW], [PROVIDER_ROW], [], [VERIFICATION_ROW]],
    });
    mockedGetAdapter.mockReturnValue({
      displayName: "Resend",
      getDomainVerificationRecords: vi.fn().mockResolvedValue({
        supported: true,
        records: [{ type: "TXT", name: "example.com", value: "v=spf1" }],
      }),
    } as unknown as ReturnType<typeof getAdapter>);

    const result = await startDomainProviderVerification({
      sendingDomainId: "sd_001",
      emailProviderId: "ep_001",
    });

    expect(result.providerSupported).toBe(true);
    expect(result.verification.id).toBe("dpv_001");
  });

  it("tells the operator to paste the records when the provider has no records API", async () => {
    installDb({
      selectRows: [[DOMAIN_ROW], [PROVIDER_ROW], [], [VERIFICATION_ROW]],
    });
    mockedGetAdapter.mockReturnValue({
      displayName: "Brevo",
    } as unknown as ReturnType<typeof getAdapter>);

    const result = await startDomainProviderVerification({
      sendingDomainId: "sd_001",
      emailProviderId: "ep_001",
    });

    expect(result.providerSupported).toBe(false);
    expect(result.instructions).toContain("Brevo");
  });

  it("reports a provider failure without failing the whole action", async () => {
    installDb({
      selectRows: [[DOMAIN_ROW], [PROVIDER_ROW], [], [VERIFICATION_ROW]],
    });
    mockedGetAdapter.mockReturnValue({
      displayName: "Resend",
      getDomainVerificationRecords: vi.fn().mockRejectedValue(new Error("Resend returned 401")),
    } as unknown as ReturnType<typeof getAdapter>);

    const result = await startDomainProviderVerification({
      sendingDomainId: "sd_001",
      emailProviderId: "ep_001",
    });

    expect(result.providerError).toContain("Resend returned 401");
    expect(result.providerSupported).toBe(true);
  });

  it("keeps the stored records when the provider reports none", async () => {
    const stored = {
      ...VERIFICATION_ROW,
      status: "verified",
      dnsRecords: JSON.stringify([{ type: "TXT", name: "example.com", value: "v=spf1" }]),
    };
    const mock = installDb({
      selectRows: [[DOMAIN_ROW], [PROVIDER_ROW], [stored], [stored]],
    });
    mockedGetAdapter.mockReturnValue({
      displayName: "Resend",
      getDomainVerificationRecords: vi.fn().mockResolvedValue({
        supported: true,
        records: [],
      }),
    } as unknown as ReturnType<typeof getAdapter>);

    const result = await startDomainProviderVerification({
      sendingDomainId: "sd_001",
      emailProviderId: "ep_001",
    });

    expect(result.verification.status).toBe("verified");
    expect(result.verification.dnsRecords).toEqual([
      { type: "TXT", name: "example.com", value: "v=spf1" },
    ]);
    expect(mock.set).not.toHaveBeenCalled();
  });

  it("keeps a verified status when the provider still reports the same records", async () => {
    const stored = {
      ...VERIFICATION_ROW,
      status: "verified",
      dnsRecords: JSON.stringify([{ type: "TXT", name: "example.com", value: "v=spf1" }]),
    };
    const mock = installDb({
      selectRows: [[DOMAIN_ROW], [PROVIDER_ROW], [stored], [stored]],
    });
    mockedGetAdapter.mockReturnValue({
      displayName: "Resend",
      getDomainVerificationRecords: vi.fn().mockResolvedValue({
        supported: true,
        records: [{ type: "TXT", name: "example.com", value: "v=spf1" }],
      }),
    } as unknown as ReturnType<typeof getAdapter>);

    const result = await startDomainProviderVerification({
      sendingDomainId: "sd_001",
      emailProviderId: "ep_001",
    });

    expect(result.verification.status).toBe("verified");
    expect(mock.set).not.toHaveBeenCalled();
  });

  it("resets the status when the provider asks for different records", async () => {
    const stored = {
      ...VERIFICATION_ROW,
      status: "verified",
      dnsRecords: JSON.stringify([{ type: "TXT", name: "example.com", value: "v=spf1" }]),
    };
    const mock = installDb({
      selectRows: [[DOMAIN_ROW], [PROVIDER_ROW], [stored], [stored]],
    });
    mockedGetAdapter.mockReturnValue({
      displayName: "Resend",
      getDomainVerificationRecords: vi.fn().mockResolvedValue({
        supported: true,
        records: [{ type: "TXT", name: "example.com", value: "v=spf1 -new" }],
      }),
    } as unknown as ReturnType<typeof getAdapter>);

    await startDomainProviderVerification({
      sendingDomainId: "sd_001",
      emailProviderId: "ep_001",
    });

    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending", verifiedAt: null, lastCheckedAt: null }),
    );
  });
});
