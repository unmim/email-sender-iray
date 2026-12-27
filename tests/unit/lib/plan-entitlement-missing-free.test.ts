import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/plan-queries", () => ({ fetchActivePlanForOrg: vi.fn() }));
vi.mock("@/lib/plan-grants", () => ({ fetchActiveGrantForOrg: vi.fn() }));

vi.mock("@/lib/plans-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/plans-data")>();
  return {
    ...actual,
    PLANS_SEED: actual.PLANS_SEED.filter((plan) => plan.slug !== "free"),
  };
});

describe("FREE_PLAN without a free seed row", () => {
  it("falls back to empty feature JSON instead of throwing", async () => {
    const { FREE_PLAN } = await import("@/lib/plan-entitlement");

    expect(FREE_PLAN.features).toBe("{}");
  });
});
