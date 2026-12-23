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
import { getSuppression, listSuppressions } from "@/actions/suppressions/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const SUPPRESSION_ROW = {
  id: "sup_001",
  organizationId: "org_001",
  emailAddress: "blocked@example.com",
  reason: "bounced",
  sourceProviderId: "ep_001",
  sourceEventId: null,
  note: "Hard bounce",
  createdAt: "2026-09-20T04:00:00.000Z",
};

const SECOND_ROW = {
  ...SUPPRESSION_ROW,
  id: "sup_002",
  emailAddress: "complainer@example.com",
  reason: "complained",
};

function mockSelectDb(options: {
  limitRows?: Record<string, unknown>[];
  orderByRows?: Record<string, unknown>[];
  pagedRows?: Record<string, unknown>[];
}): { limit: ReturnType<typeof vi.fn>; offset: ReturnType<typeof vi.fn> } {
  const limit = vi.fn().mockResolvedValue(options.limitRows ?? []);
  const offset = vi.fn().mockResolvedValue(options.pagedRows ?? []);
  const pagedLimit = vi.fn().mockReturnValue({ offset });
  const orderBy = options.pagedRows
    ? vi.fn().mockReturnValue({ limit: pagedLimit })
    : vi.fn().mockResolvedValue(options.orderByRows ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    orderBy,
  } as unknown as ReturnType<typeof getDb>);
  return { limit, offset };
}

describe("getSuppression", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockSelectDb({});
  });

  it("returns a single suppression", async () => {
    mockSelectDb({ limitRows: [SUPPRESSION_ROW] });

    const result = await getSuppression({ id: "sup_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toEqual(SUPPRESSION_ROW);
    expect(Array.isArray(result)).toBe(false);
  });

  it("throws 404 when the suppression does not exist", async () => {
    mockSelectDb({ limitRows: [] });

    await expect(getSuppression({ id: "sup_ghost" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when neither id nor organizationId is provided", async () => {
    await expect(getSuppression({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("returns the org's suppression list", async () => {
    mockSelectDb({ orderByRows: [SECOND_ROW, SUPPRESSION_ROW] });

    const result = await getSuppression({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(Array.isArray(result)).toBe(true);
    expect(result).toEqual([SECOND_ROW, SUPPRESSION_ROW]);
  });

  it("propagates membership failures", async () => {
    mockSelectDb({ limitRows: [SUPPRESSION_ROW] });
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getSuppression({ id: "sup_001" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });
});

describe("listSuppressions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
  });

  it("returns paginated suppressions", async () => {
    const { offset } = mockSelectDb({ pagedRows: [SUPPRESSION_ROW] });

    const result = await listSuppressions({
      organizationId: "org_001",
      reason: "bounced",
      limit: 25,
      offset: 50,
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(offset).toHaveBeenCalledTimes(1);
    expect(result).toEqual([SUPPRESSION_ROW]);
  });

  it("throws 400 when organizationId is missing", async () => {
    await expect(listSuppressions({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });
});
