import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/plan-queries", () => ({ fetchActivePlanForOrg: vi.fn() }));
vi.mock("@/lib/plan-grants", () => ({ fetchActiveGrantForOrg: vi.fn() }));

vi.mock("@/lib/plans-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/plans-data")>();
  return { ...actual, PLANS_SEED: [...actual.PLANS_SEED].reverse() };
});

import { FREE_PLAN } from "@/lib/plan-entitlement";

describe("FREE_PLAN seed lookup", () => {
  it("selects the free seed row by slug regardless of seed order", () => {
    const features = JSON.parse(FREE_PLAN.features ?? "null") as Record<string, unknown>;

    expect(features.maxTeamMembers).toBe(2);
    expect(features.logRetentionDays).toBe(14);
  });
});
