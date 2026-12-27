import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/plan-grants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/plan-grants")>();
  return { ...actual, listGrants: vi.fn() };
});

import { getDb } from "@/lib/db/db";
import { requireAdmin } from "@/lib/services/auth";
import { listGrants } from "@/lib/plan-grants";
import { AuthorizationError } from "@/domain/errors";
import { mockDb } from "../_db-mock";
import { listPlanGrants } from "@/actions/plan-grants/list";

const mockedGetDb = vi.mocked(getDb);
const mockedRequireAdmin = vi.mocked(requireAdmin);
const mockedListGrants = vi.mocked(listGrants);

const GRANT_ENTRY = {
  grant: {
    id: "grant_001",
    organizationId: "org_001",
    planId: "plan_pro",
    reason: "Beta tester #3",
    startsAt: "2026-11-01T00:00:00.000Z",
    endsAt: null,
    revokedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
  },
  plan: { id: "plan_pro", slug: "pro", name: "Pro" },
  organization: { id: "org_001", name: "Acme Inc", slug: "acme" },
};

function adminSession(): Awaited<ReturnType<typeof requireAdmin>> {
  return {
    user: { id: "user_sysadmin", email: "admin@test.com", name: "Admin", role: "admin" },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof requireAdmin>>;
}

describe("listPlanGrants", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedRequireAdmin.mockResolvedValue(adminSession());
    const mock = mockDb();
    mockedGetDb.mockReturnValue(mock.db);
    mockedListGrants.mockResolvedValue([
      GRANT_ENTRY as unknown as Awaited<ReturnType<typeof listGrants>>[number],
    ]);
  });

  it("returns the serialized grants for the requested organization", async () => {
    const result = await listPlanGrants({ organizationId: "org_001" });

    expect(mockedListGrants).toHaveBeenCalledWith(expect.anything(), { organizationId: "org_001" });
    expect(result).toEqual([
      {
        id: "grant_001",
        organizationId: "org_001",
        organizationName: "Acme Inc",
        planId: "plan_pro",
        planSlug: "pro",
        planName: "Pro",
        reason: "Beta tester #3",
        startsAt: "2026-11-01T00:00:00.000Z",
        endsAt: null,
        revokedAt: null,
        createdAt: "2026-11-01T00:00:00.000Z",
      },
    ]);
  });

  it("throws 403 when the caller is not a platform admin", async () => {
    mockedRequireAdmin.mockRejectedValue(new AuthorizationError("Admin access required"));

    await expect(listPlanGrants({ organizationId: "org_001" })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    expect(mockedListGrants).not.toHaveBeenCalled();
  });
});
