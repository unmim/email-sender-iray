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

vi.mock("@/lib/plan-grants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/plan-grants")>();
  return { ...actual, grantPlan: vi.fn() };
});

import { getDb } from "@/lib/db/db";
import { requireAdmin } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { grantPlan as issueGrant } from "@/lib/plan-grants";
import { AuthorizationError } from "@/domain/errors";
import { mockDb } from "../_db-mock";
import { grantPlan } from "@/actions/plan-grants/grant";

const mockedGetDb = vi.mocked(getDb);
const mockedRequireAdmin = vi.mocked(requireAdmin);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedIssueGrant = vi.mocked(issueGrant);

const ORG_ROW = { id: "org_001", name: "Acme Inc" };

const PRO_PLAN = {
  id: "plan_pro",
  slug: "pro",
  name: "Pro",
  includedVolume: 250000,
  features: JSON.stringify({ maxTeamMembers: 20 }),
};

const GRANT_ROW = {
  id: "grant_001",
  organizationId: "org_001",
  planId: "plan_pro",
  grantedByUserId: "user_sysadmin",
  revokedByUserId: null,
  reason: "Beta tester #3",
  startsAt: "2026-11-09T12:00:00.000Z",
  endsAt: "2026-12-31T23:59:59.999Z",
  revokedAt: null,
  createdAt: "2026-11-09T12:00:00.000Z",
  updatedAt: "2026-11-09T12:00:00.000Z",
};

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_sysadmin", email: "admin@test.com", name: "Admin", role: "admin" },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

function installDb(selectRows: Record<string, unknown>[][] = [[ORG_ROW]]): void {
  const mock = mockDb({ selectRows });
  mockedGetDb.mockReturnValue(mock.db);
}

describe("grantPlan", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    installDb();
    mockedIssueGrant.mockResolvedValue({
      grant: GRANT_ROW,
      plan: PRO_PLAN,
      revokedGrantIds: [],
    } as unknown as Awaited<ReturnType<typeof issueGrant>>);
  });

  it("grants the plan and records an admin audit entry", async () => {
    const result = await grantPlan({
      organizationId: "org_001",
      planSlug: "pro",
      endsAt: "2026-12-31",
      reason: "Beta tester #3",
    });

    expect(mockedIssueGrant).toHaveBeenCalledTimes(1);
    const grantInput = mockedIssueGrant.mock.calls[0]?.[1];
    expect(grantInput).toMatchObject({
      organizationId: "org_001",
      planSlug: "pro",
      actorUserId: "user_sysadmin",
      reason: "Beta tester #3",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_sysadmin",
      action: "admin.plan_grant_created",
      targetType: "plan_grant",
      targetId: "grant_001",
      metadata: {
        planSlug: "pro",
        endsAt: "2026-12-31T23:59:59.999Z",
        revokedGrantIds: [],
      },
    });
    expect(result).toEqual({
      id: "grant_001",
      organizationId: "org_001",
      organizationName: "Acme Inc",
      planId: "plan_pro",
      planSlug: "pro",
      planName: "Pro",
      reason: "Beta tester #3",
      startsAt: "2026-11-09T12:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
      revokedAt: null,
      createdAt: "2026-11-09T12:00:00.000Z",
    });
  });

  it("stores a blank reason as null and no end date as an open-ended grant", async () => {
    await grantPlan({ organizationId: "org_001", planSlug: "pro", reason: "   " });

    const grantInput = mockedIssueGrant.mock.calls[0]?.[1];
    expect(grantInput).toMatchObject({ reason: null, endsAt: null });
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(grantPlan({ organizationId: "", planSlug: "pro" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedRequireAdmin).not.toHaveBeenCalled();
    expect(mockedIssueGrant).not.toHaveBeenCalled();
  });

  it("throws 400 when planSlug is missing", async () => {
    await expect(grantPlan({ organizationId: "org_001", planSlug: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedIssueGrant).not.toHaveBeenCalled();
  });

  it("throws 400 when the Free tier is requested", async () => {
    await expect(grantPlan({ organizationId: "org_001", planSlug: "free" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedIssueGrant).not.toHaveBeenCalled();
  });

  it("throws 400 when the end date is malformed", async () => {
    await expect(
      grantPlan({ organizationId: "org_001", planSlug: "pro", endsAt: "31-12-2026" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedIssueGrant).not.toHaveBeenCalled();
  });

  it("throws 400 when the end date is in the past", async () => {
    await expect(
      grantPlan({ organizationId: "org_001", planSlug: "pro", endsAt: "2020-01-01" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedIssueGrant).not.toHaveBeenCalled();
  });

  it("throws 400 when the reason is longer than 500 characters", async () => {
    await expect(
      grantPlan({ organizationId: "org_001", planSlug: "pro", reason: "x".repeat(501) }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedIssueGrant).not.toHaveBeenCalled();
  });

  it("throws 403 when the caller is not a platform admin — no grant, no audit", async () => {
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));

    await expect(grantPlan({ organizationId: "org_001", planSlug: "pro" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    expect(mockedIssueGrant).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("throws 404 when the organization does not exist", async () => {
    installDb([[]]);

    await expect(
      grantPlan({ organizationId: "org_missing", planSlug: "pro" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedIssueGrant).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });
});
