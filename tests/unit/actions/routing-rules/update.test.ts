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
import { updateRoutingRule } from "@/actions/routing-rules/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const UPDATED_ROW = {
  id: "rr_001",
  organizationId: "org_001",
  name: "Renamed Route",
  matchType: "tag",
  matchValue: "welcome",
  providerOrder: '["ep_9"]',
  priority: 5,
  isActive: 0,
  createdAt: "2026-09-20T04:00:00.000Z",
  updatedAt: "2026-09-21T04:00:00.000Z",
};

function mockUpdateDb(rows: Record<string, unknown>[]): {
  update: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
} {
  const update = vi.fn().mockReturnThis();
  const set = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    update,
    set,
    where: vi.fn().mockReturnThis(),
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return { update, set };
}

describe("updateRoutingRule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockUpdateDb([UPDATED_ROW]);
  });

  it("updates fields, serializes providerOrder, and returns the parsed row", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    const result = await updateRoutingRule({
      id: "rr_001",
      organizationId: "org_001",
      data: {
        name: "Renamed Route",
        matchType: "tag",
        matchValue: "welcome",
        providerOrder: ["ep_9"],
        priority: 5,
        isActive: false,
      },
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Renamed Route",
        matchType: "tag",
        matchValue: "welcome",
        providerOrder: '["ep_9"]',
        priority: 5,
        isActive: false,
        updatedAt: expect.any(String),
      }),
    );
    expect(result).toMatchObject({
      id: "rr_001",
      providerOrder: ["ep_9"],
    });
  });

  it("clears matchValue when null is provided", async () => {
    const { set } = mockUpdateDb([UPDATED_ROW]);

    await updateRoutingRule({
      id: "rr_001",
      organizationId: "org_001",
      data: { matchValue: null },
    });

    expect(set).toHaveBeenCalledWith(expect.objectContaining({ matchValue: null }));
  });

  it("throws 400 when id is missing", async () => {
    await expect(
      updateRoutingRule({
        id: "",
        organizationId: "org_001",
        data: { name: "X" },
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      updateRoutingRule({
        id: "rr_001",
        organizationId: "org_001",
        data: { name: "Renamed Route" },
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
  });

  it("throws 400 when no updatable fields are present", async () => {
    const { update } = mockUpdateDb([]);

    await expect(
      updateRoutingRule({ id: "rr_001", organizationId: "org_001", data: {} }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(update).not.toHaveBeenCalled();
  });

  it("throws 404 when the rule no longer exists", async () => {
    mockUpdateDb([]);

    await expect(
      updateRoutingRule({
        id: "rr_ghost",
        organizationId: "org_001",
        data: { name: "Renamed Route" },
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(
      updateRoutingRule({
        id: "rr_001",
        organizationId: "org_001",
        data: { name: "Renamed Route" },
      }),
    ).rejects.toThrow("Not a member of this organization");
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a routing_rule.updated audit log with changed field names", async () => {
    mockUpdateDb([UPDATED_ROW]);

    await updateRoutingRule({
      id: "rr_001",
      organizationId: "org_001",
      data: { name: "Renamed Route", priority: 5 },
    });

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        action: "routing_rule.updated",
        targetType: "routing_rule",
        targetId: "rr_001",
        metadata: { fields: expect.arrayContaining(["name", "priority"]) },
      }),
    );
  });
});
