import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/actions/_lib/membership", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/actions/_lib/membership")>();
  return { ...actual, verifyOrgMembershipOrNotFound: vi.fn() };
});
vi.mock("@/lib/plan-limits", () => ({
  assertRecipientProfileCap: vi.fn(),
  getOrgPlanLimits: vi.fn(),
  FREE_PLAN_LIMITS: { maxRecipientProfiles: 3, aiRequestsPerDay: 10 },
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { verifyOrgMembershipOrNotFound } from "@/actions/_lib/membership";
import { listRecipientProfiles, getRecipientProfile } from "@/actions/recipient-profiles/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedNotFoundMembership = vi.mocked(verifyOrgMembershipOrNotFound);

const PROFILE = {
  id: "rp_001",
  organizationId: "org_001",
  name: "Acme Ops",
  purpose: null,
  preferences: null,
  tone: null,
  instructions: null,
  createdAt: "2026-10-26T00:00:00.000Z",
  updatedAt: "2026-10-27T00:00:00.000Z",
};

function mockSelectResult(perCall: unknown[][]): void {
  let call = 0;
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn(() => {
      const rows = perCall[call] ?? [];
      call += 1;
      return Promise.resolve(rows);
    }),
  } as unknown as ReturnType<typeof getDb>);
}

describe("listRecipientProfiles", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue({ role: "owner", userId: "u1" } as never);
  });

  it("verifies membership and returns serialized profiles newest first", async () => {
    mockSelectResult([[PROFILE, { ...PROFILE, id: "rp_002" }]]);

    const rows = await listRecipientProfiles("org_001");

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "rp_001", organizationId: "org_001" });
    expect(rows[1]?.purpose).toBeNull();
  });

  it("requires organizationId", async () => {
    try {
      await listRecipientProfiles("");
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("getRecipientProfile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedNotFoundMembership.mockResolvedValue({
      id: "mem_1",
    } as Awaited<ReturnType<typeof verifyOrgMembershipOrNotFound>>);
  });

  it("returns the serialized profile after verifying membership", async () => {
    mockSelectResult([[PROFILE]]);

    const profile = await getRecipientProfile("rp_001", "org_001");

    expect(profile).toMatchObject({ id: "rp_001", name: "Acme Ops" });
    expect(mockedNotFoundMembership).toHaveBeenCalledWith("org_001", "Profile");
  });

  it("returns a uniform 404 for an unknown profile", async () => {
    mockSelectResult([[]]);

    try {
      await getRecipientProfile("rp_missing", "org_001");
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
  });

  it("requires both id and organizationId", async () => {
    try {
      await getRecipientProfile("", "org_001");
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });
});
