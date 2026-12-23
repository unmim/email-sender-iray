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
import { getProviderQuota } from "@/actions/email-providers/quota";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);

function mockQuotaDb(
  connections: { id: string }[],
  counters: { key: string; count: number }[] = [],
): { select: ReturnType<typeof vi.fn> } {
  const select = vi
    .fn()
    .mockImplementationOnce(() => ({
      from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(connections) }),
    }))
    .mockImplementationOnce(() => ({
      from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(counters) }),
    }));
  mockedGetDb.mockReturnValue({ select } as unknown as ReturnType<typeof getDb>);
  return { select };
}

describe("getProviderQuota", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    mockedVerifyMembership.mockResolvedValue({
      role: "owner",
      userId: "user_1",
    } as unknown as Awaited<ReturnType<typeof verifyOrganizationMembership>>);
  });

  it("returns the current day and month usage per connection", async () => {
    const dayIndex = Math.floor(NOW / 1000 / 86_400);
    const monthIndex = new Date(NOW).getUTCFullYear() * 12 + new Date(NOW).getUTCMonth();
    mockQuotaDb(
      [{ id: "ep_a" }, { id: "ep_b" }],
      [
        { key: `provider-quota:org_001:ep_a:day:${dayIndex}`, count: 12 },
        { key: `provider-quota:org_001:ep_a:month:${monthIndex}`, count: 340 },
      ],
    );

    const usage = await getProviderQuota({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(usage).toEqual({
      ep_a: { dayUsed: 12, monthUsed: 340 },
      ep_b: { dayUsed: 0, monthUsed: 0 },
    });
  });

  it("returns an empty map when the organization has no connections", async () => {
    mockQuotaDb([], []);

    const usage = await getProviderQuota({ organizationId: "org_001" });

    expect(usage).toEqual({});
  });

  it("rejects a missing organization id with 400", async () => {
    await expect(getProviderQuota({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates the membership error for an unauthorized organization", async () => {
    mockedVerifyMembership.mockRejectedValue(
      new Error("You are not a member of this organization"),
    );

    await expect(getProviderQuota({ organizationId: "org_other" })).rejects.toThrow(
      "You are not a member of this organization",
    );
    expect(mockedGetDb).not.toHaveBeenCalled();
  });
});
