import { describe, it, expect } from "vitest";
import { fakeStripeSecretKey } from "../../helpers/fake-keys";
import {
  CURRENT_CONSENT_VERSION,
  EXCLUDED_DATA_CATEGORIES,
  isConsentActive,
  isEligibleForContribution,
  isExcludedCategory,
  pickContributableFields,
} from "@/lib/data-contribution";
import type { DataContributionConsent } from "@/lib/db/schema";

function consentRow(overrides: Partial<DataContributionConsent> = {}): DataContributionConsent {
  return {
    id: "dcc_001",
    organizationId: "org_001",
    consentVersion: CURRENT_CONSENT_VERSION,
    consentedAt: "2026-09-29T10:00:00.000Z",
    revokedAt: null,
    consentedByUserId: "user_001",
    createdAt: "2026-09-29T10:00:00.000Z",
    updatedAt: "2026-09-29T10:00:00.000Z",
    ...overrides,
  };
}

describe("isConsentActive", () => {
  it("returns false when no consent record exists", () => {
    expect(isConsentActive(null)).toBe(false);
    expect(isConsentActive(undefined)).toBe(false);
  });

  it("returns false when consent was never given", () => {
    expect(isConsentActive(consentRow({ consentedAt: null }))).toBe(false);
  });

  it("returns true for explicit unrevoked consent", () => {
    expect(isConsentActive(consentRow())).toBe(true);
  });

  it("returns false after revocation", () => {
    expect(isConsentActive(consentRow({ revokedAt: "2026-09-29T11:00:00.000Z" }))).toBe(false);
  });
});

describe("isEligibleForContribution", () => {
  it("denies contribution without consent", () => {
    const result = isEligibleForContribution(null, "org_001", "org_001");
    expect(result).toEqual({ eligible: false, reason: "no_active_consent" });
  });

  it("allows contribution with explicit same-org consent", () => {
    const result = isEligibleForContribution(consentRow(), "org_001", "org_001");
    expect(result).toEqual({ eligible: true, reason: "consented" });
  });

  it("denies contribution after revocation", () => {
    const result = isEligibleForContribution(
      consentRow({ revokedAt: "2026-09-29T11:00:00.000Z" }),
      "org_001",
      "org_001",
    );
    expect(result).toEqual({ eligible: false, reason: "no_active_consent" });
  });

  it("denies cross-organization contribution", () => {
    const result = isEligibleForContribution(consentRow(), "org_001", "org_002");
    expect(result).toEqual({ eligible: false, reason: "organization_mismatch" });
  });

  it("keeps a previous consent version identifiable", () => {
    const stale = consentRow({ consentVersion: "v0" });
    expect(stale.consentVersion).not.toBe(CURRENT_CONSENT_VERSION);
    expect(isConsentActive(stale)).toBe(true);
    expect(isEligibleForContribution(stale, "org_001", "org_001").eligible).toBe(true);
  });
});

describe("excluded data", () => {
  it("flags every mandated sensitive category as excluded", () => {
    for (const category of [
      "passwords",
      "authentication_tokens",
      "api_keys",
      "oauth_credentials",
      "provider_credentials",
      "billing_information",
      "payment_information",
      "session_data",
      "security_secrets",
      "internal_application_secrets",
      "audit_security_information",
    ]) {
      expect(isExcludedCategory(category)).toBe(true);
    }
    expect(EXCLUDED_DATA_CATEGORIES.length).toBeGreaterThanOrEqual(11);
  });

  it("does not flag allowlisted email metadata as excluded", () => {
    expect(isExcludedCategory("fromDomain")).toBe(false);
    expect(isExcludedCategory("subject")).toBe(false);
  });

  it("strips non-allowlisted fields before any future pipeline use", () => {
    const picked = pickContributableFields({
      fromDomain: "example.com",
      subject: "Hello",
      htmlBody: "<h1>Secret content</h1>",
      api_keys: fakeStripeSecretKey("stripped"),
      provider_credentials: "encrypted-blob",
    });
    expect(picked).toEqual({ fromDomain: "example.com", subject: "Hello" });
    expect("htmlBody" in picked).toBe(false);
    expect("api_keys" in picked).toBe(false);
  });
});
