import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { deleteRoutingRule } from "@/actions/routing-rules/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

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

function mockDeleteDb(rows: Record<string, unknown>[]): ReturnType<typeof vi.fn> {
  const returning = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    delete: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return returning;
}

describe("deleteRoutingRule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockDeleteDb([RULE_ROW]);
  });

  it("deletes the rule and returns the serialized row", async () => {
    const result = await deleteRoutingRule({
      id: "rr_001",
      organizationId: "org_001",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(RULE_ROW);
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      deleteRoutingRule({ id: "rr_001", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when id is missing", async () => {
    await expect(deleteRoutingRule({ id: "", organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when no rule was deleted", async () => {
    mockDeleteDb([]);

    await expect(
      deleteRoutingRule({ id: "rr_ghost", organizationId: "org_001" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(deleteRoutingRule({ id: "rr_001", organizationId: "org_001" })).rejects.toThrow(
      "Not a member of this organization",
    );
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a routing_rule.deleted audit log after delete", async () => {
    await deleteRoutingRule({ id: "rr_001", organizationId: "org_001" });

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        action: "routing_rule.deleted",
        targetType: "routing_rule",
        targetId: "rr_001",
      }),
    );
  });
});
