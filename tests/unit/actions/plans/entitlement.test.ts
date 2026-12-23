import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/plan-entitlement", () => ({ resolvePlanEntitlement: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { resolvePlanEntitlement } from "@/lib/plan-entitlement";
import { getPlanEntitlement } from "@/actions/plans/entitlement";
import { AuthorizationError } from "@/domain/errors";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedResolve = vi.mocked(resolvePlanEntitlement);

const ORG_ID = "org_001";
const DB = { select: vi.fn() } as unknown as ReturnType<typeof getDb>;

function entitlement(overrides: Record<string, unknown> = {}) {
  return {
    source: "subscription",
    plan: { slug: "pro", name: "Pro" },
    includedVolume: 250000,
    subscription: {
      status: "active",
      currentPeriodStart: "2026-11-01T00:00:00.000Z",
      currentPeriodEnd: "2026-12-01T00:00:00.000Z",
    },
    grant: null,
    ...overrides,
  } as unknown as Awaited<ReturnType<typeof resolvePlanEntitlement>>;
}

beforeEach(() => {
  vi.resetAllMocks();
  mockedGetDb.mockReturnValue(DB);
  mockedVerifyMembership.mockResolvedValue({ role: "member" } as unknown as Awaited<
    ReturnType<typeof verifyOrganizationMembership>
  >);
});

describe("getPlanEntitlement", () => {
  it("requires an organization id and skips authorization", async () => {
    await expect(getPlanEntitlement({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "organizationId is required",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
    expect(mockedResolve).not.toHaveBeenCalled();
  });

  it("checks organization membership before resolving the plan", async () => {
    mockedResolve.mockResolvedValue(entitlement());

    await getPlanEntitlement({ organizationId: ORG_ID });

    expect(mockedVerifyMembership).toHaveBeenCalledWith(ORG_ID);
    expect(mockedResolve).toHaveBeenCalledWith(DB, ORG_ID);
  });

  it("returns subscription details for an entitled organization", async () => {
    mockedResolve.mockResolvedValue(entitlement());

    await expect(getPlanEntitlement({ organizationId: ORG_ID })).resolves.toEqual({
      source: "subscription",
      planSlug: "pro",
      planName: "Pro",
      includedVolume: 250000,
      grantEndsAt: null,
      subscriptionStatus: "active",
      currentPeriodStart: "2026-11-01T00:00:00.000Z",
      currentPeriodEnd: "2026-12-01T00:00:00.000Z",
    });
  });

  it("returns manual grant details without subscription fields", async () => {
    mockedResolve.mockResolvedValue(
      entitlement({
        source: "manual_grant",
        plan: { slug: "starter", name: "Starter" },
        includedVolume: 50000,
        subscription: null,
        grant: { endsAt: "2026-12-31T00:00:00.000Z" },
      }),
    );

    await expect(getPlanEntitlement({ organizationId: ORG_ID })).resolves.toEqual({
      source: "manual_grant",
      planSlug: "starter",
      planName: "Starter",
      includedVolume: 50000,
      grantEndsAt: "2026-12-31T00:00:00.000Z",
      subscriptionStatus: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
    });
  });

  it("returns open-ended manual grants with a null expiry", async () => {
    mockedResolve.mockResolvedValue(
      entitlement({
        source: "manual_grant",
        plan: { slug: "enterprise", name: "Enterprise" },
        includedVolume: 1000000,
        subscription: null,
        grant: { endsAt: null },
      }),
    );

    const result = await getPlanEntitlement({ organizationId: ORG_ID });

    expect(result.grantEndsAt).toBeNull();
    expect(result.subscriptionStatus).toBeNull();
  });

  it("returns the free tier when there is neither subscription nor grant", async () => {
    mockedResolve.mockResolvedValue(
      entitlement({
        source: "free",
        plan: { slug: "free", name: "Free" },
        includedVolume: 10000,
        subscription: null,
        grant: null,
      }),
    );

    const result = await getPlanEntitlement({ organizationId: ORG_ID });

    expect(result).toMatchObject({
      source: "free",
      planSlug: "free",
      includedVolume: 10000,
      grantEndsAt: null,
      subscriptionStatus: null,
    });
  });

  it("propagates membership failures without resolving the plan", async () => {
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError());

    await expect(getPlanEntitlement({ organizationId: ORG_ID })).rejects.toThrow(
      AuthorizationError,
    );
    expect(mockedResolve).not.toHaveBeenCalled();
  });
});
