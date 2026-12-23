import type { DataContributionConsent } from "@/lib/db/schema";

export const CURRENT_CONSENT_VERSION = "v1";

export const EXCLUDED_DATA_CATEGORIES = [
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
] as const;

export type ExcludedDataCategory = (typeof EXCLUDED_DATA_CATEGORIES)[number];

export const CONTRIBUTABLE_EMAIL_FIELDS = [
  "fromDomain",
  "subject",
  "tag",
  "eventType",
  "occurredAt",
  "providerSlug",
] as const;

export type ContributableEmailField = (typeof CONTRIBUTABLE_EMAIL_FIELDS)[number];

export type ContributionStage = "eligibility" | "sanitization" | "classification" | "dataset";

export interface ContributionEligibility {
  eligible: boolean;
  reason: string;
}

export function isConsentActive(consent: DataContributionConsent | null | undefined): boolean {
  if (!consent) return false;
  return consent.consentedAt !== null && consent.revokedAt === null;
}

export function isEligibleForContribution(
  consent: DataContributionConsent | null | undefined,
  consentOrganizationId: string,
  messageOrganizationId: string,
): ContributionEligibility {
  if (!isConsentActive(consent)) {
    return { eligible: false, reason: "no_active_consent" };
  }
  if (consentOrganizationId !== messageOrganizationId) {
    return { eligible: false, reason: "organization_mismatch" };
  }
  return { eligible: true, reason: "consented" };
}

export function isExcludedCategory(category: string): boolean {
  return (EXCLUDED_DATA_CATEGORIES as readonly string[]).includes(category);
}

export function pickContributableFields(
  record: Record<string, unknown>,
): Partial<Record<ContributableEmailField, unknown>> {
  const picked: Partial<Record<ContributableEmailField, unknown>> = {};
  for (const field of CONTRIBUTABLE_EMAIL_FIELDS) {
    if (field in record) {
      picked[field] = record[field];
    }
  }
  return picked;
}
