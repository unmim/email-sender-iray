import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/plan-limits", () => ({
  assertRoutingRuleCap: vi.fn(),
}));

vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { assertRoutingRuleCap } from "@/lib/plan-limits";
import { recordAudit } from "@/actions/_lib/audit";
import { createRoutingRule } from "@/actions/routing-rules/create";
import { PlanLimitError } from "@/domain/errors";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAssertCap = vi.mocked(assertRoutingRuleCap);
const mockedRecordAudit = vi.mocked(recordAudit);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const INSERTED_ROW = {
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

const BASE_INPUT = {
  organizationId: "org_001",
  name: "Priority Route",
};

function mockInsertDb(rows: Record<string, unknown>[]): {
  values: ReturnType<typeof vi.fn>;
} {
  const values = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    insert: vi.fn().mockReturnThis(),
    values,
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

describe("createRoutingRule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedAssertCap.mockResolvedValue(undefined);
    mockInsertDb([INSERTED_ROW]);
  });

  it("inserts the rule with defaults and parses providerOrder back to an array", async () => {
    const { values } = mockInsertDb([INSERTED_ROW]);

    const result = await createRoutingRule(BASE_INPUT);

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedAssertCap).toHaveBeenCalledWith("org_001");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        name: "Priority Route",
        matchType: "all",
        matchValue: null,
        providerOrder: "[]",
        priority: 100,
        isActive: true,
      }),
    );
    expect(result.providerOrder).toEqual(["ep_1", "ep_2"]);
    expect(result.id).toBe("rr_001");
  });

  it("persists matchType, matchValue, providerOrder, priority, and isActive", async () => {
    const { values } = mockInsertDb([INSERTED_ROW]);

    await createRoutingRule({
      organizationId: "org_001",
      name: "Domain Tag Route",
      matchType: "domain",
      matchValue: "example.com",
      providerOrder: ["ep_1", "ep_2"],
      priority: 10,
      isActive: false,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Domain Tag Route",
        matchType: "domain",
        matchValue: "example.com",
        providerOrder: '["ep_1","ep_2"]',
        priority: 10,
        isActive: false,
      }),
    );
  });

  it("trims the rule name before storing it", async () => {
    const { values } = mockInsertDb([INSERTED_ROW]);

    await createRoutingRule({ ...BASE_INPUT, name: "  Padded  " });

    expect(values).toHaveBeenCalledWith(expect.objectContaining({ name: "Padded" }));
  });

  it("throws 400 before membership check when organizationId or name is missing", async () => {
    await expect(createRoutingRule({ organizationId: "", name: "Rule" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createRoutingRule({ organizationId: "org_001", name: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(
      createRoutingRule({ organizationId: "org_001", name: "   " }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403 before the plan cap check", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(createRoutingRule(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    expect(mockedAssertCap).not.toHaveBeenCalled();
  });

  it("propagates the plan-limit error when the routing rule cap is reached", async () => {
    mockedAssertCap.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows up to 3 routing rules. Upgrade for unlimited rules.",
        "maxRoutingRules",
      ),
    );

    await expect(createRoutingRule(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
    });
  });

  it("throws 500 when the insert returns no row", async () => {
    mockInsertDb([]);

    await expect(createRoutingRule(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
    });
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("records a routing_rule.created audit log after insert", async () => {
    mockInsertDb([INSERTED_ROW]);

    await createRoutingRule(BASE_INPUT);

    expect(mockedRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        action: "routing_rule.created",
        targetType: "routing_rule",
        targetId: "rr_001",
        metadata: { name: "Priority Route" },
      }),
    );
  });
});
