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
import { getCurrentUsage } from "@/actions/usage-ledger/current";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const USAGE_ROW = {
  periodStart: "2025-09-01T00:00:00.000Z",
  periodEnd: "2025-09-30T23:59:59.999Z",
  emailsSent: 42,
  totalCostMicros: "16800",
  planIncludedVolume: 1000,
  overageCount: 0,
};

function mockUsageLookup(rows: Record<string, unknown>[]): void {
  const chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  };
  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
}

describe("getCurrentUsage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockUsageLookup([USAGE_ROW]);
  });

  it("returns the current month usage entry", async () => {
    const result = await getCurrentUsage({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(USAGE_ROW);
  });

  it("returns null when no usage is recorded this month", async () => {
    mockUsageLookup([]);

    const result = await getCurrentUsage({ organizationId: "org_001" });

    expect(result).toBeNull();
  });

  it("requires organizationId", async () => {
    await expect(getCurrentUsage({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("propagates authentication errors", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getCurrentUsage({ organizationId: "org_forbidden" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });
});
