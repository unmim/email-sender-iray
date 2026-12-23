import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

import { getDb } from "@/lib/db/db";
import {
  getOrgPlanLimits,
  assertTeamMemberCap,
  assertProviderCap,
  assertRoutingRuleCap,
  getLogRetentionCutoff,
  FREE_PLAN_LIMITS,
} from "@/lib/plan-limits";
import { PlanLimitError } from "@/domain/errors";

const mockedGetDb = vi.mocked(getDb);

interface SelectChain {
  from: ReturnType<typeof vi.fn>;
  innerJoin?: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  limit?: ReturnType<typeof vi.fn>;
}

function joinChain(rows: Record<string, unknown>[]): SelectChain {
  return {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockImplementation(() => Promise.resolve(rows)),
  };
}

function countChain(value: number): SelectChain {
  return {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue([{ value }]),
  };
}

function mockSelectQueue(builders: (() => SelectChain)[]): void {
  let i = 0;
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockImplementation(() => {
      const index = Math.min(i, builders.length - 1);
      i += 1;
      const build = builders[index];
      return build ? build() : joinChain([]);
    }),
  } as unknown as ReturnType<typeof getDb>);
}

const freeJoin = (): SelectChain => joinChain([]);
const paidJoin = (features: Record<string, unknown>): SelectChain =>
  joinChain([
    {
      subscription: { id: "sub1", status: "active" },
      plan: { id: "p1", features: JSON.stringify(features) },
    },
  ]);
const grantJoin = (features: Record<string, unknown>): SelectChain =>
  joinChain([
    {
      grant: {
        id: "grant1",
        startsAt: "2020-01-01T00:00:00.000Z",
        endsAt: null,
        revokedAt: null,
      },
      plan: { id: "p1", slug: "pro", features: JSON.stringify(features) },
    },
  ]);

/**
 * The Free path resolves the entitlement with two reads — the subscription
 * lookup and the manual-grant lookup — before the count queries run.
 */
const freePlanQueue = (rest: (() => SelectChain)[] = []): (() => SelectChain)[] => [
  freeJoin,
  freeJoin,
  ...rest,
];

describe("getOrgPlanLimits", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns free plan limits when no active subscription", async () => {
    mockSelectQueue([freeJoin]);
    await expect(getOrgPlanLimits("org")).resolves.toEqual(FREE_PLAN_LIMITS);
  });

  it("parses plan features when subscription is active", async () => {
    mockSelectQueue([() => paidJoin({ maxTeamMembers: 10 })]);
    const limits = await getOrgPlanLimits("org");
    expect(limits.maxTeamMembers).toBe(10);
    expect(limits.maxConnectedProviders).toBe(FREE_PLAN_LIMITS.maxConnectedProviders);
  });

  it("parses plan features from an active manual grant when there is no subscription", async () => {
    mockSelectQueue([freeJoin, () => grantJoin({ maxTeamMembers: 20 })]);
    const limits = await getOrgPlanLimits("org");
    expect(limits.maxTeamMembers).toBe(20);
  });

  it("prefers the subscription over a manual grant", async () => {
    mockSelectQueue([
      () => paidJoin({ maxTeamMembers: 5 }),
      () => grantJoin({ maxTeamMembers: 20 }),
    ]);
    const limits = await getOrgPlanLimits("org");
    expect(limits.maxTeamMembers).toBe(5);
  });
});

describe("assertTeamMemberCap", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("passes when under free plan seat cap", async () => {
    mockSelectQueue(freePlanQueue([() => countChain(1), () => countChain(0)]));
    await expect(assertTeamMemberCap("org")).resolves.toBeUndefined();
  });

  it("throws PlanLimitError when seats are at cap", async () => {
    mockSelectQueue(freePlanQueue([() => countChain(2), () => countChain(0)]));
    const error = await assertTeamMemberCap("org").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitError);
    expect(error).toMatchObject({
      limitKey: "maxTeamMembers",
      statusCode: 402,
    });
  });

  it("counts pending invites toward the seat cap", async () => {
    mockSelectQueue(freePlanQueue([() => countChain(1), () => countChain(1)]));
    await expect(assertTeamMemberCap("org")).rejects.toThrow(PlanLimitError);
  });

  it("skips counting when plan is unlimited", async () => {
    mockSelectQueue([
      () => paidJoin({ maxTeamMembers: -1 }),
      () => countChain(999),
      () => countChain(999),
    ]);
    await expect(assertTeamMemberCap("org")).resolves.toBeUndefined();
  });
});

describe("assertProviderCap", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("passes when under provider cap", async () => {
    mockSelectQueue(freePlanQueue([() => countChain(2)]));
    await expect(assertProviderCap("org")).resolves.toBeUndefined();
  });

  it("throws when at provider cap", async () => {
    mockSelectQueue(freePlanQueue([() => countChain(3)]));
    const error = await assertProviderCap("org").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitError);
    expect(error).toMatchObject({ limitKey: "maxConnectedProviders" });
  });

  it("skips when unlimited", async () => {
    mockSelectQueue([() => paidJoin({ maxConnectedProviders: -1 }), () => countChain(100)]);
    await expect(assertProviderCap("org")).resolves.toBeUndefined();
  });
});

describe("assertRoutingRuleCap", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("passes when under rule cap", async () => {
    mockSelectQueue(freePlanQueue([() => countChain(1)]));
    await expect(assertRoutingRuleCap("org")).resolves.toBeUndefined();
  });

  it("throws when at rule cap", async () => {
    mockSelectQueue(freePlanQueue([() => countChain(3)]));
    const error = await assertRoutingRuleCap("org").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitError);
    expect(error).toMatchObject({ limitKey: "maxRoutingRules" });
  });

  it("skips when unlimited", async () => {
    mockSelectQueue([() => paidJoin({ maxRoutingRules: -1 }), () => countChain(50)]);
    await expect(assertRoutingRuleCap("org")).resolves.toBeUndefined();
  });
});

describe("getLogRetentionCutoff", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns null for unlimited retention", async () => {
    mockSelectQueue([() => paidJoin({ logRetentionDays: -1 })]);
    await expect(getLogRetentionCutoff("org")).resolves.toBeNull();
  });

  it("returns ISO cutoff date based on retention days", async () => {
    mockSelectQueue([freeJoin]);
    const cutoff = await getLogRetentionCutoff("org");
    expect(cutoff).not.toBeNull();
    const parsed = new Date(cutoff as string);
    expect(Number.isNaN(parsed.getTime())).toBe(false);
    const expected = Date.now() - FREE_PLAN_LIMITS.logRetentionDays * 86_400_000;
    expect(Math.abs(parsed.getTime() - expected)).toBeLessThan(5_000);
  });
});
