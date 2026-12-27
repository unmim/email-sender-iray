import { describe, it, expect } from "vitest";
import { buildProviderDownPayload } from "@/lib/webhooks/fan-out";
import { matchesSubscription } from "@/lib/webhooks/dispatch";

const INPUT = {
  organizationId: "org_001",
  providerId: "prov_001",
  providerSlug: "resend",
  status: "down",
  consecutiveFailures: 5,
  circuitOpenUntil: "2026-10-14T01:00:00.000Z",
  occurredAt: "2026-10-14T00:30:00.000Z",
};

describe("buildProviderDownPayload", () => {
  it("builds a provider.down payload with org-scoped data", async () => {
    const payload = await buildProviderDownPayload(INPUT);
    expect(payload.type).toBe("provider.down");
    expect(payload.createdAt).toBe(INPUT.occurredAt);
    expect(payload.data).toEqual({
      organizationId: "org_001",
      providerId: "prov_001",
      providerSlug: "resend",
      status: "down",
      consecutiveFailures: 5,
      circuitOpenUntil: "2026-10-14T01:00:00.000Z",
    });
    expect(payload.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it("produces a stable id for identical inputs", async () => {
    const first = await buildProviderDownPayload(INPUT);
    const again = await buildProviderDownPayload(INPUT);
    expect(again.id).toBe(first.id);
  });

  it("changes the id when the circuit window changes", async () => {
    const first = await buildProviderDownPayload(INPUT);
    const other = await buildProviderDownPayload({
      ...INPUT,
      circuitOpenUntil: "2026-10-14T02:00:00.000Z",
    });
    expect(other.id).not.toBe(first.id);
  });

  it("matches empty and provider.down subscriptions but not email-only ones", async () => {
    const payload = await buildProviderDownPayload(INPUT);
    expect(matchesSubscription([], payload.type)).toBe(true);
    expect(matchesSubscription(["provider.down"], payload.type)).toBe(true);
    expect(matchesSubscription(["delivered"], payload.type)).toBe(false);
  });
});
