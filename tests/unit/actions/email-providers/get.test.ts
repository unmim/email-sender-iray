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
import { getEmailProvider } from "@/actions/email-providers/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const PROVIDER_ROW = {
  id: "ep_001",
  organizationId: "org_001",
  providerId: "resend",
  displayName: "Resend Prod",
  encryptedCredentials: "enc",
  encryptedWebhookSecret: null,
  encryptionKeyVersion: 1,
  isEnabled: 1,
  priority: 100,
  costPerEmailMicros: "0",
  dailyLimit: null,
  monthlyLimit: null,
  createdAt: "2026-09-20T04:00:00.000Z",
  updatedAt: "2026-09-20T04:00:00.000Z",
};

const SECOND_ROW = {
  ...PROVIDER_ROW,
  id: "ep_002",
  displayName: "Brevo Backup",
};

function mockSelectDb(options: {
  limitRows?: Record<string, unknown>[];
  orderByRows?: Record<string, unknown>[];
}): { limit: ReturnType<typeof vi.fn>; orderBy: ReturnType<typeof vi.fn> } {
  const limit = vi.fn().mockResolvedValue(options.limitRows ?? []);
  const orderBy = vi.fn().mockResolvedValue(options.orderByRows ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    orderBy,
  } as unknown as ReturnType<typeof getDb>);
  return { limit, orderBy };
}

describe("getEmailProvider", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockSelectDb({});
  });

  it("returns a single provider and verifies membership against the provider's org", async () => {
    mockSelectDb({ limitRows: [PROVIDER_ROW] });

    const result = await getEmailProvider({ id: "ep_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(PROVIDER_ROW);
    expect(Array.isArray(result)).toBe(false);
  });

  it("throws 404 when the provider id does not exist", async () => {
    mockSelectDb({ limitRows: [] });

    await expect(getEmailProvider({ id: "ep_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when neither id nor organizationId is provided", async () => {
    await expect(getEmailProvider({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("returns the org's provider list ordered by creation date", async () => {
    mockSelectDb({ orderByRows: [SECOND_ROW, PROVIDER_ROW] });

    const result = await getEmailProvider({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(Array.isArray(result)).toBe(true);
    expect(result).toEqual([SECOND_ROW, PROVIDER_ROW]);
  });

  it("propagates membership failures for providers in another org", async () => {
    mockSelectDb({ limitRows: [PROVIDER_ROW] });
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getEmailProvider({ id: "ep_001" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });
});
