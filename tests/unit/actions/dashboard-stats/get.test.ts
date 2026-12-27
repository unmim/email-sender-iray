import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/actions/usage-ledger/current", () => ({
  getCurrentUsage: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { getCurrentUsage } from "@/actions/usage-ledger/current";
import { getOrgDashboardStats } from "@/actions/dashboard-stats/get";
import { mockDb } from "../_db-mock";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedGetCurrentUsage = vi.mocked(getCurrentUsage);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const CURRENT_USAGE = {
  periodStart: "2026-10-01T00:00:00.000Z",
  periodEnd: "2026-10-31T23:59:59.999Z",
  emailsSent: 42,
  totalCostMicros: "16800",
  planIncludedVolume: 10000,
  overageCount: 0,
};

const RECENT_ROWS = [
  {
    id: "msg_001",
    subject: "Weekly summary",
    toAddresses: '["ada@example.com"]',
    status: "delivered",
    createdAt: "2026-11-20T10:00:00.000Z",
  },
];

function mockCounts(rows: Array<Record<string, unknown>[]>): void {
  const { db } = mockDb({ selectRows: rows });
  mockedGetDb.mockReturnValue(db);
}

const BASE_COUNTS = [[{ value: 12 }], [{ value: 3 }], [{ value: 2 }], [{ value: 5 }]];

describe("getOrgDashboardStats", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockedGetCurrentUsage.mockResolvedValue(CURRENT_USAGE);
    mockCounts([
      ...BASE_COUNTS,
      [{ value: 4 }],
      [{ value: 6 }],
      [{ value: 1 }],
      [{ value: 2 }],
      RECENT_ROWS,
    ]);
  });

  it("returns real counts, scheduling state, and current-month usage", async () => {
    const result = await getOrgDashboardStats({ organizationId: "org_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedGetCurrentUsage).toHaveBeenCalledWith({
      organizationId: "org_001",
    });
    expect(result).toEqual({
      emailMessages: 12,
      emailProviders: 3,
      apiKeys: 2,
      suppressions: 5,
      activeSchedules: 4,
      pendingScheduledMessages: 6,
      failedMessages: 1,
      pendingApprovals: 2,
      recentMessages: [
        {
          id: "msg_001",
          subject: "Weekly summary",
          toAddresses: ["ada@example.com"],
          status: "delivered",
          createdAt: "2026-11-20T10:00:00.000Z",
        },
      ],
      usage: {
        emailsSent: 42,
        totalCostMicros: "16800",
      },
    });
  });

  it("returns zeroed stats, an empty recent list, and null usage for an empty org", async () => {
    mockCounts([[], [], [], [], [], [], [], [], []]);
    mockedGetCurrentUsage.mockResolvedValue(null);

    const result = await getOrgDashboardStats({ organizationId: "org_empty" });

    expect(result).toEqual({
      emailMessages: 0,
      emailProviders: 0,
      apiKeys: 0,
      suppressions: 0,
      activeSchedules: 0,
      pendingScheduledMessages: 0,
      failedMessages: 0,
      pendingApprovals: 0,
      recentMessages: [],
      usage: null,
    });
  });

  it("falls back to an empty recipient list for malformed stored JSON", async () => {
    mockCounts([
      ...BASE_COUNTS,
      [{ value: 0 }],
      [{ value: 0 }],
      [{ value: 0 }],
      [{ value: 0 }],
      [{ ...RECENT_ROWS[0], toAddresses: "not-json" }],
    ]);

    const result = await getOrgDashboardStats({ organizationId: "org_001" });

    expect(result.recentMessages[0]?.toAddresses).toEqual([]);
  });

  it("requires organizationId", async () => {
    await expect(getOrgDashboardStats({ organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("propagates membership verification errors", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(getOrgDashboardStats({ organizationId: "org_forbidden" })).rejects.toThrow(
      "Not a member of this organization",
    );
  });
});
