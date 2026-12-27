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
  return { ...actual, revokePlanGrant: vi.fn() };
});

import { getDb } from "@/lib/db/db";
import { requireAdmin } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { revokePlanGrant as revokeGrantRow } from "@/lib/plan-grants";
import { AuthorizationError } from "@/domain/errors";
import { mockDb } from "../_db-mock";
import { revokePlanGrant } from "@/actions/plan-grants/revoke";

const mockedGetDb = vi.mocked(getDb);
const mockedRequireAdmin = vi.mocked(requireAdmin);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedRevokeGrantRow = vi.mocked(revokeGrantRow);

const REVOKED_ROW = {
  id: "grant_001",
  organizationId: "org_001",
  planId: "plan_pro",
  grantedByUserId: "user_sysadmin",
  revokedByUserId: "user_sysadmin",
  reason: "Beta tester #3",
  startsAt: "2026-11-01T00:00:00.000Z",
  endsAt: null,
  revokedAt: "2026-11-09T12:00:00.000Z",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-09T12:00:00.000Z",
};

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_sysadmin", email: "admin@test.com", name: "Admin", role: "admin" },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

describe("revokePlanGrant", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    const mock = mockDb();
    mockedGetDb.mockReturnValue(mock.db);
    mockedRevokeGrantRow.mockResolvedValue(
      REVOKED_ROW as unknown as Awaited<ReturnType<typeof revokeGrantRow>>,
    );
  });

  it("revokes the grant and records an admin audit entry", async () => {
    const result = await revokePlanGrant({ grantId: "grant_001" });

    expect(mockedRevokeGrantRow).toHaveBeenCalledWith(
      expect.anything(),
      "grant_001",
      "user_sysadmin",
    );
    expect(mockedRecordAudit).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorUserId: "user_sysadmin",
      action: "admin.plan_grant_revoked",
      targetType: "plan_grant",
      targetId: "grant_001",
      metadata: { planId: "plan_pro" },
    });
    expect(result).toEqual({
      id: "grant_001",
      organizationId: "org_001",
      planId: "plan_pro",
      revokedAt: "2026-11-09T12:00:00.000Z",
    });
  });

  it("throws 400 when grantId is missing", async () => {
    await expect(revokePlanGrant({ grantId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedRevokeGrantRow).not.toHaveBeenCalled();
  });

  it("throws 403 when the caller is not a platform admin — no revoke, no audit", async () => {
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));

    await expect(revokePlanGrant({ grantId: "grant_001" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    expect(mockedRevokeGrantRow).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });
});
