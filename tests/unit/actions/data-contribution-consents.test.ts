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
import { getDataContributionConsent } from "@/actions/data-contribution-consents/get";
import { updateDataContributionConsent } from "@/actions/data-contribution-consents/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { userId: "user_001", role } as unknown as Membership;
}

const CONSENT_ROW = {
  id: "dcc_001",
  organizationId: "org_001",
  consentVersion: "v1",
  consentedAt: "2026-09-29T10:00:00.000Z",
  revokedAt: null,
  consentedByUserId: "user_001",
  createdAt: "2026-09-29T10:00:00.000Z",
  updatedAt: "2026-09-29T10:00:00.000Z",
};

function mockDb(options: {
  selectRows?: Record<string, unknown>[];
  insertRows?: Record<string, unknown>[];
  updateRows?: Record<string, unknown>[];
}): void {
  const limit = vi
    .fn()
    .mockResolvedValueOnce(options.selectRows ?? [])
    .mockResolvedValue([]);
  const returningInsert = vi.fn().mockResolvedValue(options.insertRows ?? []);
  const returningUpdate = vi.fn().mockResolvedValue(options.updateRows ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnValue({ returning: returningInsert }),
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({ returning: returningUpdate }),
      }),
    }),
  } as unknown as ReturnType<typeof getDb>);
}

describe("getDataContributionConsent", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
  });

  it("returns the org consent after verifying membership", async () => {
    mockDb({ selectRows: [CONSENT_ROW] });

    const result = await getDataContributionConsent({
      organizationId: "org_001",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      organizationId: "org_001",
      consentVersion: "v1",
    });
  });

  it("returns null when the org never consented", async () => {
    mockDb({ selectRows: [] });

    const result = await getDataContributionConsent({
      organizationId: "org_001",
    });

    expect(result).toBeNull();
  });

  it("propagates membership failures for foreign orgs", async () => {
    mockDb({ selectRows: [CONSENT_ROW] });
    mockedVerifyMembership.mockRejectedValue(
      new Error("You are not a member of this organization"),
    );

    await expect(getDataContributionConsent({ organizationId: "org_002" })).rejects.toThrow(
      "You are not a member of this organization",
    );
  });
});

describe("updateDataContributionConsent", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
  });

  it("records explicit opt-in with the current consent version", async () => {
    mockDb({ selectRows: [], insertRows: [CONSENT_ROW] });

    const result = await updateDataContributionConsent({
      organizationId: "org_001",
      consented: true,
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      organizationId: "org_001",
      consentVersion: "v1",
      revokedAt: null,
    });
    expect(result.consentedAt).not.toBeNull();
  });

  it("revokes consent by stamping revokedAt", async () => {
    mockDb({
      selectRows: [CONSENT_ROW],
      updateRows: [{ ...CONSENT_ROW, revokedAt: "2026-09-29T11:00:00.000Z" }],
    });

    const result = await updateDataContributionConsent({
      organizationId: "org_001",
      consented: false,
    });

    expect(result.revokedAt).not.toBeNull();
  });

  it("rejects revoking when no consent record exists", async () => {
    mockDb({ selectRows: [] });

    await expect(
      updateDataContributionConsent({
        organizationId: "org_001",
        consented: false,
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("blocks writes for non-members", async () => {
    mockDb({ selectRows: [] });
    mockedVerifyMembership.mockRejectedValue(
      new Error("You are not a member of this organization"),
    );

    await expect(
      updateDataContributionConsent({
        organizationId: "org_002",
        consented: true,
      }),
    ).rejects.toThrow("You are not a member of this organization");
  });
});
