export interface PricingFeatures {
  maxTeamMembers: number;
  maxConnectedProviders: number;
  maxRoutingRules: number;
  maxVerifiedDomains: number;
  maxRecipientProfiles: number;
  aiRequestsPerDay: number;
  logRetentionDays: number;
  auditLogAccess: boolean;
  logExport: boolean;
  advancedRouting: boolean;
  support: string;
  customVolume: boolean;
  maxPendingScheduledEmails: number;
  maxScheduleHorizonDays: number;
  maxActiveRecurringSchedules: number;
  minRecurringIntervalMinutes: number;
}

const DEFAULT_FEATURES: PricingFeatures = {
  maxTeamMembers: 0,
  maxConnectedProviders: 0,
  maxRoutingRules: 0,
  maxVerifiedDomains: 0,
  maxRecipientProfiles: 0,
  aiRequestsPerDay: 0,
  logRetentionDays: 0,
  auditLogAccess: false,
  logExport: false,
  advancedRouting: false,
  support: "community",
  customVolume: false,
  maxPendingScheduledEmails: 0,
  maxScheduleHorizonDays: 0,
  maxActiveRecurringSchedules: 0,
  minRecurringIntervalMinutes: 0,
};

const SUPPORT_LABELS: Record<string, string> = {
  community: "Community support",
  email: "Email support",
  priority: "Priority support",
  dedicated: "Dedicated support",
};

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown): boolean {
  return typeof value === "boolean" ? value : false;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function toNumber(value: string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDollars(dollars: number): string {
  return Number.isInteger(dollars) ? dollars.toString() : dollars.toFixed(2);
}

export function parsePricingFeatures(raw: string | null | undefined): PricingFeatures {
  if (!raw) return { ...DEFAULT_FEATURES };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_FEATURES };
  }

  if (typeof parsed !== "object" || parsed === null) {
    return { ...DEFAULT_FEATURES };
  }

  const obj = parsed as Record<string, unknown>;

  return {
    maxTeamMembers: asNumber(obj.maxTeamMembers, 0),
    maxConnectedProviders: asNumber(obj.maxConnectedProviders, 0),
    maxRoutingRules: asNumber(obj.maxRoutingRules, 0),
    maxVerifiedDomains: asNumber(obj.maxVerifiedDomains, 0),
    maxRecipientProfiles: asNumber(obj.maxRecipientProfiles, 0),
    aiRequestsPerDay: asNumber(obj.aiRequestsPerDay, 0),
    logRetentionDays: asNumber(obj.logRetentionDays, 0),
    auditLogAccess: asBoolean(obj.auditLogAccess),
    logExport: asBoolean(obj.logExport),
    advancedRouting: asBoolean(obj.advancedRouting),
    support: asString(obj.support, "community"),
    customVolume: asBoolean(obj.customVolume),
    maxPendingScheduledEmails: asNumber(obj.maxPendingScheduledEmails, 0),
    maxScheduleHorizonDays: asNumber(obj.maxScheduleHorizonDays, 0),
    maxActiveRecurringSchedules: asNumber(obj.maxActiveRecurringSchedules, 0),
    minRecurringIntervalMinutes: asNumber(obj.minRecurringIntervalMinutes, 0),
  };
}

export function formatPlanPrice(priceMicros: string | null | undefined, slug: string): string {
  const dollars = toNumber(priceMicros) / 1_000_000;
  const price = `$${formatDollars(dollars)}`;
  return slug === "enterprise" ? `From ${price}` : price;
}

export function formatIncludedVolume(includedVolume: number): string {
  return `${includedVolume.toLocaleString("en-US")} emails / month`;
}

export function formatLimitValue(value: number): string {
  return value === -1 ? "Unlimited" : value.toLocaleString("en-US");
}

export function formatSupportLevel(support: string): string {
  return SUPPORT_LABELS[support] ?? support;
}

export function formatLogRetention(days: number): string {
  return days === -1 ? "Unlimited" : `${days} days`;
}

export function formatFeatureAvailability(value: boolean): string {
  return value ? "Included" : "Not included";
}
