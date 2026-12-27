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
import { getSubscription } from "@/actions/subscriptions/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const SUBSCRIPTION_ROW = {
  id: "sub_001",
  organizationId: "org_001",
  paddleSubscriptionId: "ps_001",
  paddleCustomerId: "pc_001",
  planId: "plan_001",
  includedVolume: 50000,
  status: "active",
  currentPeriodStart: "2026-09-01T00:00:00.000Z",
  currentPeriodEnd: "2026-10-01T00:00:00.000Z",
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

describe("getSubscription", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("returns the organization subscription", async () => {
    installDb({ selectRows: [[SUBSCRIPTION_ROW]] });

    const result = await getSubscription({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(SUBSCRIPTION_ROW);
  });

  it("returns null instead of throwing when the org has no subscription", async () => {
    installDb({ selectRows: [[]] });

    const result = await getSubscription({ organizationId: "org_001" });

    expect(result).toBeNull();
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(getSubscription({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getSubscription({ organizationId: "org_forbidden" })).rejects.toThrow("no access");
  });

  it("allows plain members to read the subscription", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    installDb({ selectRows: [[SUBSCRIPTION_ROW]] });

    const result = await getSubscription({ organizationId: "org_001" });

    expect(result).toEqual(SUBSCRIPTION_ROW);
  });
});
