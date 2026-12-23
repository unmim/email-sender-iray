import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/billing/retention-purge", () => ({
  retentionCutoffForOrg: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { retentionCutoffForOrg } from "@/lib/billing/retention-purge";
import { getWebhookDeliveries } from "@/actions/webhook-endpoints/deliveries";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedCutoff = vi.mocked(retentionCutoffForOrg);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const ROW = {
  id: "wd_001",
  endpointId: "wh_001",
  eventId: "evt_outbound_001",
  eventType: "delivered",
  attempt: 1,
  outcome: "delivered",
  statusCode: 200,
  error: null,
  createdAt: "2026-11-05T10:00:00.000Z",
};

function mockListDb(rows: Record<string, unknown>[] = [ROW]) {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn(() => ({ orderBy: vi.fn(() => ({ limit })) }));
  mockedGetDb.mockReturnValue({
    select: vi.fn(() => ({ from: vi.fn(() => ({ where })) })),
  } as unknown as ReturnType<typeof getDb>);
  return { limit, where };
}

describe("getWebhookDeliveries", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockedCutoff.mockResolvedValue("2026-10-22T00:00:00.000Z");
    mockListDb();
  });

  it("verifies membership and returns the organization's attempts", async () => {
    const result = await getWebhookDeliveries({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedCutoff).toHaveBeenCalledWith(expect.anything(), "org_001");
    expect(result).toEqual([ROW]);
  });

  it("scopes an endpoint view to that endpoint", async () => {
    const { where } = mockListDb();

    await getWebhookDeliveries({ organizationId: "org_001", endpointId: "wh_001" });

    expect(where).toHaveBeenCalledTimes(1);
  });

  it("bounds the requested limit", async () => {
    const { limit } = mockListDb();

    await getWebhookDeliveries({ organizationId: "org_001", limit: 0 });
    expect(limit).toHaveBeenLastCalledWith(1);

    await getWebhookDeliveries({ organizationId: "org_001", limit: 5000 });
    expect(limit).toHaveBeenLastCalledWith(200);
  });

  it("applies no retention filter for an unlimited retention plan", async () => {
    const { where } = mockListDb();
    mockedCutoff.mockResolvedValue(null);

    await expect(getWebhookDeliveries({ organizationId: "org_001" })).resolves.toEqual([ROW]);
    expect(where).toHaveBeenCalledTimes(1);
  });

  it("requires an organization", async () => {
    await expect(getWebhookDeliveries({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });
});
