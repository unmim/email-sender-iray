import type { NewPlan } from "./db/schema";

/**
 * Canonical subscription plan tiers (verified against 2026 competitor pricing:
 * Courier, SuprSend, Novu, Resend, Postmark, as of 2026).
 *
 * Prices are stored in micro-USD (1 USD = 1,000,000 micros).
 * Included volume is routed emails per month and is a hard limit: sending
 * pauses at it and resumes at the start of the next billing period. ESIray
 * bills the monthly plan price only — there is no overage price and no
 * one-time charge.
 *
 * Plan feature limits are stored as a JSON object on the `features` column.
 * The limit keys are consumed by `src/lib/plan-limits.ts`. A value of -1
 * means "unlimited".
 */

export const UNLIMITED = -1;

export const FREE_PLAN_INCLUDED_VOLUME = 10000;

/**
 * Tiers that can be issued as a manual plan grant (STEP 4).
 *
 * The Free tier is the fallback for every organization, so it is not
 * grantable: revoking a grant is the downgrade path back to Free.
 */
export const GRANTABLE_PLAN_SLUGS = ["starter", "pro", "enterprise"] as const;

export type GrantablePlanSlug = (typeof GRANTABLE_PLAN_SLUGS)[number];

export function isGrantablePlanSlug(slug: string): slug is GrantablePlanSlug {
  return (GRANTABLE_PLAN_SLUGS as readonly string[]).includes(slug);
}

/**
 * AI assistant allowances (per organization, per UTC day).
 *
 * The built-in Cloudflare Workers AI provider is operator-funded: the free
 * allocation is 10,000 Neurons/day account-wide (verified against
 * developers.cloudflare.com/workers-ai/platform/pricing — no payment method
 * or Workers Paid subscription required for standard models). With the
 * default small model a request costs roughly 30-40 Neurons, so the global
 * allowance in `src/lib/ai/config.ts` stays well inside the free allocation
 * even when every per-plan slot is used. These numbers are deliberately
 * conservative and fully adjustable in this one file.
 */
export const PLAN_AI_REQUESTS_PER_DAY = {
  free: 10,
  starter: 30,
  pro: 100,
  enterprise: 250,
} as const;

export const PLAN_MAX_RECIPIENT_PROFILES = {
  free: 3,
  starter: 10,
  pro: 50,
  enterprise: UNLIMITED,
} as const;

/**
 * One-time scheduled email limits (S6.1)
 * "Pending" = email_messages rows with status 'scheduled' for the organization.
 * Downgrade policy: never cancel existing scheduled messages; only block NEW creations over the cap.
 */
export const PLAN_MAX_PENDING_SCHEDULED_EMAILS = {
  free: 10,
  starter: 100,
  pro: 1000,
  enterprise: 5000,
} as const;

/**
 * Schedule horizon limits (S6.1)
 * Maximum days into the future a one-time scheduled email can be sent.
 */
export const PLAN_MAX_SCHEDULE_HORIZON_DAYS = {
  free: 14,
  starter: 60,
  pro: 180,
  enterprise: 365,
} as const;

/**
 * Recurring schedule limits (S6.2 / S3.4) - defined now, enforced later in S3.4
 * Fail closed: 0 means "recurring not allowed".
 */
export const PLAN_MAX_ACTIVE_RECURRING_SCHEDULES = {
  free: 1,
  starter: 5,
  pro: 25,
  enterprise: 100,
} as const;

export const PLAN_MIN_RECURRING_INTERVAL_MINUTES = {
  free: 1440,
  starter: 60,
  pro: 15,
  enterprise: 5,
} as const;

/**
 * The canonical plan catalog.
 *
 * `overagePricePerEmailMicros` is `"0"` for every plan: ESIray bills the
 * monthly plan price only. Each plan has a hard monthly email cap and
 * sending pauses at it — there is no overage price and no one-time charge.
 */
export const PLANS_SEED: NewPlan[] = [
  {
    slug: "free",
    name: "Free",
    priceMicros: "0",
    includedVolume: FREE_PLAN_INCLUDED_VOLUME,
    overagePricePerEmailMicros: "0",
    features: JSON.stringify({
      maxTeamMembers: 2,
      maxConnectedProviders: 3,
      maxRoutingRules: 3,
      maxVerifiedDomains: 1,
      maxRecipientProfiles: PLAN_MAX_RECIPIENT_PROFILES.free,
      aiRequestsPerDay: PLAN_AI_REQUESTS_PER_DAY.free,
      logRetentionDays: 14,
      auditLogAccess: false,
      logExport: false,
      advancedRouting: false,
      support: "community",
      maxPendingScheduledEmails: PLAN_MAX_PENDING_SCHEDULED_EMAILS.free,
      maxScheduleHorizonDays: PLAN_MAX_SCHEDULE_HORIZON_DAYS.free,
      maxActiveRecurringSchedules: PLAN_MAX_ACTIVE_RECURRING_SCHEDULES.free,
      minRecurringIntervalMinutes: PLAN_MIN_RECURRING_INTERVAL_MINUTES.free,
    }),
    isActive: true,
  },
  {
    slug: "starter",
    name: "Starter",
    priceMicros: "19000000",
    includedVolume: 50000,
    overagePricePerEmailMicros: "0",
    features: JSON.stringify({
      maxTeamMembers: 5,
      maxConnectedProviders: 8,
      maxRoutingRules: UNLIMITED,
      maxVerifiedDomains: 3,
      maxRecipientProfiles: PLAN_MAX_RECIPIENT_PROFILES.starter,
      aiRequestsPerDay: PLAN_AI_REQUESTS_PER_DAY.starter,
      logRetentionDays: 45,
      auditLogAccess: false,
      logExport: false,
      advancedRouting: false,
      support: "email",
      maxPendingScheduledEmails: PLAN_MAX_PENDING_SCHEDULED_EMAILS.starter,
      maxScheduleHorizonDays: PLAN_MAX_SCHEDULE_HORIZON_DAYS.starter,
      maxActiveRecurringSchedules: PLAN_MAX_ACTIVE_RECURRING_SCHEDULES.starter,
      minRecurringIntervalMinutes: PLAN_MIN_RECURRING_INTERVAL_MINUTES.starter,
    }),
    isActive: true,
  },
  {
    slug: "pro",
    name: "Pro",
    priceMicros: "69000000",
    includedVolume: 250000,
    overagePricePerEmailMicros: "0",
    features: JSON.stringify({
      maxTeamMembers: 20,
      maxConnectedProviders: UNLIMITED,
      maxRoutingRules: UNLIMITED,
      maxVerifiedDomains: UNLIMITED,
      maxRecipientProfiles: PLAN_MAX_RECIPIENT_PROFILES.pro,
      aiRequestsPerDay: PLAN_AI_REQUESTS_PER_DAY.pro,
      logRetentionDays: 90,
      auditLogAccess: true,
      logExport: true,
      advancedRouting: true,
      support: "priority",
      maxPendingScheduledEmails: PLAN_MAX_PENDING_SCHEDULED_EMAILS.pro,
      maxScheduleHorizonDays: PLAN_MAX_SCHEDULE_HORIZON_DAYS.pro,
      maxActiveRecurringSchedules: PLAN_MAX_ACTIVE_RECURRING_SCHEDULES.pro,
      minRecurringIntervalMinutes: PLAN_MIN_RECURRING_INTERVAL_MINUTES.pro,
    }),
    isActive: true,
  },
  {
    slug: "enterprise",
    name: "Enterprise",
    priceMicros: "249000000",
    includedVolume: 10000000,
    overagePricePerEmailMicros: "0",
    features: JSON.stringify({
      maxTeamMembers: UNLIMITED,
      maxConnectedProviders: UNLIMITED,
      maxRoutingRules: UNLIMITED,
      maxVerifiedDomains: UNLIMITED,
      maxRecipientProfiles: PLAN_MAX_RECIPIENT_PROFILES.enterprise,
      aiRequestsPerDay: PLAN_AI_REQUESTS_PER_DAY.enterprise,
      logRetentionDays: UNLIMITED,
      auditLogAccess: true,
      logExport: true,
      advancedRouting: true,
      customVolume: true,
      support: "dedicated",
      maxPendingScheduledEmails: PLAN_MAX_PENDING_SCHEDULED_EMAILS.enterprise,
      maxScheduleHorizonDays: PLAN_MAX_SCHEDULE_HORIZON_DAYS.enterprise,
      maxActiveRecurringSchedules: PLAN_MAX_ACTIVE_RECURRING_SCHEDULES.enterprise,
      minRecurringIntervalMinutes: PLAN_MIN_RECURRING_INTERVAL_MINUTES.enterprise,
    }),
    isActive: true,
  },
] as const as NewPlan[];
