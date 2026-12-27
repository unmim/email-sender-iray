import { describe, it, expect } from "vitest";
import { isGrantActive, parseGrantEndDate } from "@/lib/plan-grants";
import { GRANTABLE_PLAN_SLUGS, PLANS_SEED, isGrantablePlanSlug } from "@/lib/plans-data";
import { ValidationError } from "@/domain/errors";

const NOW = new Date("2026-11-09T12:00:00.000Z");

function grant(overrides: {
  startsAt?: string;
  endsAt?: string | null;
  revokedAt?: string | null;
}): { startsAt: string; endsAt: string | null; revokedAt: string | null } {
  return {
    startsAt: overrides.startsAt ?? "2026-11-01T00:00:00.000Z",
    endsAt: overrides.endsAt === undefined ? null : overrides.endsAt,
    revokedAt: overrides.revokedAt === undefined ? null : overrides.revokedAt,
  };
}

describe("isGrantActive", () => {
  it("is active for a started grant without an end date", () => {
    expect(isGrantActive(grant({}), NOW)).toBe(true);
  });

  it("is active while the end date is in the future", () => {
    expect(isGrantActive(grant({ endsAt: "2026-12-31T23:59:59.999Z" }), NOW)).toBe(true);
  });

  it("is not active once revoked", () => {
    expect(isGrantActive(grant({ revokedAt: "2026-11-05T00:00:00.000Z" }), NOW)).toBe(false);
  });

  it("is not active after the end date", () => {
    expect(isGrantActive(grant({ endsAt: "2026-11-09T11:59:59.999Z" }), NOW)).toBe(false);
  });

  it("is not active before the start date", () => {
    expect(isGrantActive(grant({ startsAt: "2026-11-20T00:00:00.000Z" }), NOW)).toBe(false);
  });

  it("is not active when the start date cannot be parsed", () => {
    expect(isGrantActive(grant({ startsAt: "not-a-date" }), NOW)).toBe(false);
  });

  it("is not active when the end date cannot be parsed", () => {
    expect(isGrantActive(grant({ endsAt: "not-a-date" }), NOW)).toBe(false);
  });
});

describe("parseGrantEndDate", () => {
  it("returns the last millisecond of the requested UTC day", () => {
    expect(parseGrantEndDate("2026-12-31", NOW)).toBe("2026-12-31T23:59:59.999Z");
  });

  it("accepts a date later today", () => {
    expect(parseGrantEndDate("2026-11-09", NOW)).toBe("2026-11-09T23:59:59.999Z");
  });

  it("rejects a malformed date", () => {
    expect(() => parseGrantEndDate("31-12-2026", NOW)).toThrow(ValidationError);
  });

  it("rejects a date that does not exist", () => {
    expect(() => parseGrantEndDate("2026-02-31", NOW)).toThrow(ValidationError);
  });

  it("rejects a date in the past", () => {
    expect(() => parseGrantEndDate("2026-11-08", NOW)).toThrow(ValidationError);
  });
});

describe("grantable plan slugs", () => {
  it("covers every paid tier in the canonical plan data", () => {
    const paidSlugs = PLANS_SEED.filter((plan) => plan.priceMicros !== "0").map(
      (plan) => plan.slug,
    );
    expect([...GRANTABLE_PLAN_SLUGS].sort()).toEqual(paidSlugs.sort());
  });

  it("accepts the paid tiers", () => {
    expect(isGrantablePlanSlug("starter")).toBe(true);
    expect(isGrantablePlanSlug("pro")).toBe(true);
    expect(isGrantablePlanSlug("enterprise")).toBe(true);
  });

  it("rejects the Free tier and unknown plans", () => {
    expect(isGrantablePlanSlug("free")).toBe(false);
    expect(isGrantablePlanSlug("platinum")).toBe(false);
  });
});
