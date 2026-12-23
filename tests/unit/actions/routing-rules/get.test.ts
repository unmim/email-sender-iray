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
import { getRoutingRule } from "@/actions/routing-rules/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const RULE_ROW = {
  id: "rr_001",
  organizationId: "org_001",
  name: "Priority Route",
  matchType: "domain",
  matchValue: "example.com",
  providerOrder: '["ep_1","ep_2"]',
  priority: 10,
  isActive: 1,
  createdAt: "2026-09-20T04:00:00.000Z",
  updatedAt: "2026-09-20T04:00:00.000Z",
};

const SECOND_ROW = {
  ...RULE_ROW,
  id: "rr_002",
  name: "Catch All",
  matchType: "all",
  matchValue: null,
  providerOrder: '["ep_3"]',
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

describe("getRoutingRule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockSelectDb({});
  });

  it("returns a single rule with providerOrder parsed to an array", async () => {
    mockSelectDb({ limitRows: [RULE_ROW] });

    const result = await getRoutingRule({ id: "rr_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      id: "rr_001",
      name: "Priority Route",
      providerOrder: ["ep_1", "ep_2"],
      matchValue: "example.com",
    });
    expect(Array.isArray(result)).toBe(false);
  });

  it("parses an empty providerOrder into an empty array", async () => {
    mockSelectDb({
      limitRows: [{ ...RULE_ROW, id: "rr_empty", providerOrder: "[]" }],
    });

    const result = await getRoutingRule({ id: "rr_empty" });

    expect(result).toMatchObject({ providerOrder: [] });
  });

  it("throws 404 when the rule does not exist", async () => {
    mockSelectDb({ limitRows: [] });

    await expect(getRoutingRule({ id: "rr_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when neither id nor organizationId is provided", async () => {
    await expect(getRoutingRule({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("returns the org's rule list with providerOrder parsed", async () => {
    mockSelectDb({ orderByRows: [RULE_ROW, SECOND_ROW] });

    const result = await getRoutingRule({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual([
      expect.objectContaining({ id: "rr_001", providerOrder: ["ep_1", "ep_2"] }),
      expect.objectContaining({ id: "rr_002", providerOrder: ["ep_3"] }),
    ]);
  });

  it("propagates membership failures", async () => {
    mockSelectDb({ limitRows: [RULE_ROW] });
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getRoutingRule({ id: "rr_001" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });
});
