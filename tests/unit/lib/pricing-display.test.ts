import { describe, it, expect } from "vitest";
import {
  parsePricingFeatures,
  formatPlanPrice,
  formatIncludedVolume,
  formatLimitValue,
  formatSupportLevel,
  formatLogRetention,
  formatFeatureAvailability,
} from "../../../src/lib/pricing-display";

describe("parsePricingFeatures", () => {
  it("parses a valid features JSON string", () => {
    const raw = JSON.stringify({
      maxTeamMembers: 5,
      maxConnectedProviders: 8,
      maxRoutingRules: -1,
      maxVerifiedDomains: 3,
      logRetentionDays: 45,
      auditLogAccess: false,
      logExport: false,
      advancedRouting: false,
      support: "email",
      customVolume: false,
    });
    const result = parsePricingFeatures(raw);
    expect(result.maxTeamMembers).toBe(5);
    expect(result.maxConnectedProviders).toBe(8);
    expect(result.maxRoutingRules).toBe(-1);
    expect(result.maxVerifiedDomains).toBe(3);
    expect(result.logRetentionDays).toBe(45);
    expect(result.support).toBe("email");
    expect(result.auditLogAccess).toBe(false);
  });

  it("defaults missing fields to zero/false", () => {
    const result = parsePricingFeatures(JSON.stringify({ maxTeamMembers: 2 }));
    expect(result.maxTeamMembers).toBe(2);
    expect(result.maxConnectedProviders).toBe(0);
    expect(result.logExport).toBe(false);
    expect(result.support).toBe("community");
    expect(result.customVolume).toBe(false);
  });

  it("returns defaults for null input", () => {
    const result = parsePricingFeatures(null);
    expect(result.maxTeamMembers).toBe(0);
    expect(result.support).toBe("community");
  });

  it("returns defaults for undefined input", () => {
    const result = parsePricingFeatures(undefined);
    expect(result.maxTeamMembers).toBe(0);
  });

  it("returns defaults for invalid JSON", () => {
    const result = parsePricingFeatures("{not json");
    expect(result.maxTeamMembers).toBe(0);
    expect(result.auditLogAccess).toBe(false);
  });

  it("returns defaults for non-object JSON", () => {
    expect(parsePricingFeatures("42").maxTeamMembers).toBe(0);
    expect(parsePricingFeatures('"str"').support).toBe("community");
    expect(parsePricingFeatures("null").logRetentionDays).toBe(0);
  });

  it("coerces wrong field types to defaults", () => {
    const raw = JSON.stringify({
      maxTeamMembers: "ten",
      auditLogAccess: "yes",
      support: 42,
      logRetentionDays: Number.NaN,
    });
    const result = parsePricingFeatures(raw);
    expect(result.maxTeamMembers).toBe(0);
    expect(result.auditLogAccess).toBe(false);
    expect(result.support).toBe("community");
    expect(result.logRetentionDays).toBe(0);
  });
});

describe("formatPlanPrice", () => {
  it("formats free plan as $0", () => {
    expect(formatPlanPrice("0", "free")).toBe("$0");
  });

  it("formats integer dollar prices", () => {
    expect(formatPlanPrice("15000000", "starter")).toBe("$15");
    expect(formatPlanPrice("59000000", "pro")).toBe("$59");
  });

  it("prefixes enterprise with From", () => {
    expect(formatPlanPrice("249000000", "enterprise")).toBe("From $249");
  });

  it("formats non-integer dollars with two decimals", () => {
    expect(formatPlanPrice("15500000", "starter")).toBe("$15.50");
  });

  it("handles null and invalid input", () => {
    expect(formatPlanPrice(null, "free")).toBe("$0");
    expect(formatPlanPrice("abc", "free")).toBe("$0");
  });
});

describe("formatIncludedVolume", () => {
  it("formats with thousands separators", () => {
    expect(formatIncludedVolume(10000)).toBe("10,000 emails / month");
    expect(formatIncludedVolume(10000000)).toBe("10,000,000 emails / month");
  });
});

describe("formatLimitValue", () => {
  it("returns Unlimited for -1", () => {
    expect(formatLimitValue(-1)).toBe("Unlimited");
  });

  it("formats numbers with separators", () => {
    expect(formatLimitValue(3)).toBe("3");
    expect(formatLimitValue(1000)).toBe("1,000");
  });
});

describe("formatSupportLevel", () => {
  it("maps known support levels", () => {
    expect(formatSupportLevel("community")).toBe("Community support");
    expect(formatSupportLevel("email")).toBe("Email support");
    expect(formatSupportLevel("priority")).toBe("Priority support");
    expect(formatSupportLevel("dedicated")).toBe("Dedicated support");
  });

  it("returns raw value for unknown levels", () => {
    expect(formatSupportLevel("phone")).toBe("phone");
  });
});

describe("formatLogRetention", () => {
  it("returns Unlimited for -1", () => {
    expect(formatLogRetention(-1)).toBe("Unlimited");
  });

  it("returns days for positive values", () => {
    expect(formatLogRetention(14)).toBe("14 days");
    expect(formatLogRetention(90)).toBe("90 days");
  });
});

describe("formatFeatureAvailability", () => {
  it("maps booleans to labels", () => {
    expect(formatFeatureAvailability(true)).toBe("Included");
    expect(formatFeatureAvailability(false)).toBe("Not included");
  });
});
