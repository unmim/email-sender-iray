/**
 * Plan-limit enforcement for subscription tiers.
 *
 * Every organization has an effective plan, resolved by
 * `src/lib/plan-entitlement.ts`:
 * - An entitled Paddle subscription (status `active` or `past_due`) wins.
 * - Otherwise an active manual plan grant applies.
 * - Otherwise the organization is on the Free tier, whose limits are derived
 *   from the canonical seed data in `src/lib/plans-data.ts`.
 *
 * Limit values use the convention: -1 means unlimited.
 */

import { getDb } from "@/lib/db/db";
import type { D1Db } from "@/lib/db/d1-client";
import {
  emailProviders,
  emailMessages,
  organizationInvites,
  organizationMembers,
  recipientProfiles,
  routingRules,
  sendingDomains,
} from "@/lib/db/schema";
import { and, count, eq, gte, isNull } from "drizzle-orm";
import { PlanLimitError } from "@/domain/errors";
import { PLANS_SEED, UNLIMITED } from "@/lib/plans-data";
import { ENTITLED_SUBSCRIPTION_STATUSES } from "./plan-queries";
import { resolvePlanEntitlement } from "./plan-entitlement";

export { UNLIMITED, ENTITLED_SUBSCRIPTION_STATUSES };

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export interface PlanLimits {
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
  maxPendingScheduledEmails: number;
  maxScheduleHorizonDays: number;
  maxActiveRecurringSchedules: number;
  minRecurringIntervalMinutes: number;
}

const BASE_PLAN_LIMITS: PlanLimits = {
  maxTeamMembers: 2,
  maxConnectedProviders: 3,
  maxRoutingRules: 3,
  maxVerifiedDomains: 1,
  maxRecipientProfiles: 3,
  aiRequestsPerDay: 0,
  logRetentionDays: 14,
  auditLogAccess: false,
  logExport: false,
  advancedRouting: false,
  maxPendingScheduledEmails: 0,
  maxScheduleHorizonDays: 0,
  maxActiveRecurringSchedules: 0,
  minRecurringIntervalMinutes: 0,
};

function toLimitNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function toLimitBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function parsePlanFeatures(features: string | null | undefined): PlanLimits {
  let parsed: Record<string, unknown> = {};
  if (features) {
    try {
      parsed = JSON.parse(features) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }
  return {
    maxTeamMembers: toLimitNumber(parsed.maxTeamMembers, BASE_PLAN_LIMITS.maxTeamMembers),
    maxConnectedProviders: toLimitNumber(
      parsed.maxConnectedProviders,
      BASE_PLAN_LIMITS.maxConnectedProviders,
    ),
    maxRoutingRules: toLimitNumber(parsed.maxRoutingRules, BASE_PLAN_LIMITS.maxRoutingRules),
    maxVerifiedDomains: toLimitNumber(
      parsed.maxVerifiedDomains,
      BASE_PLAN_LIMITS.maxVerifiedDomains,
    ),
    maxRecipientProfiles: toLimitNumber(
      parsed.maxRecipientProfiles,
      BASE_PLAN_LIMITS.maxRecipientProfiles,
    ),
    aiRequestsPerDay: toLimitNumber(parsed.aiRequestsPerDay, BASE_PLAN_LIMITS.aiRequestsPerDay),
    logRetentionDays: toLimitNumber(parsed.logRetentionDays, BASE_PLAN_LIMITS.logRetentionDays),
    auditLogAccess: toLimitBoolean(parsed.auditLogAccess, BASE_PLAN_LIMITS.auditLogAccess),
    logExport: toLimitBoolean(parsed.logExport, BASE_PLAN_LIMITS.logExport),
    advancedRouting: toLimitBoolean(parsed.advancedRouting, BASE_PLAN_LIMITS.advancedRouting),
    maxPendingScheduledEmails: toLimitNumber(
      parsed.maxPendingScheduledEmails,
      BASE_PLAN_LIMITS.maxPendingScheduledEmails,
    ),
    maxScheduleHorizonDays: toLimitNumber(
      parsed.maxScheduleHorizonDays,
      BASE_PLAN_LIMITS.maxScheduleHorizonDays,
    ),
    maxActiveRecurringSchedules: toLimitNumber(
      parsed.maxActiveRecurringSchedules,
      BASE_PLAN_LIMITS.maxActiveRecurringSchedules,
    ),
    minRecurringIntervalMinutes: toLimitNumber(
      parsed.minRecurringIntervalMinutes,
      BASE_PLAN_LIMITS.minRecurringIntervalMinutes,
    ),
  };
}

const FREE_PLAN_SEED = PLANS_SEED.find((plan) => plan.slug === "free");

export const FREE_PLAN_LIMITS: PlanLimits = parsePlanFeatures(FREE_PLAN_SEED?.features);

export function isUnlimited(limit: number): boolean {
  return limit <= UNLIMITED;
}

export function isWithinLimit(currentCount: number, limit: number): boolean {
  return isUnlimited(limit) || currentCount < limit;
}

export async function getOrgPlanLimits(organizationId: string): Promise<PlanLimits> {
  const entitlement = await resolvePlanEntitlement(getDb(), organizationId);
  return parsePlanFeatures(entitlement.plan.features);
}

export async function getOrgPlanLimitsWithDb(
  db: D1Db,
  organizationId: string,
): Promise<PlanLimits> {
  const entitlement = await resolvePlanEntitlement(db, organizationId);
  return parsePlanFeatures(entitlement.plan.features);
}

async function countTeamSeats(organizationId: string): Promise<number> {
  const db = getDb();
  const now = new Date().toISOString();
  const [members] = await db
    .select({ value: count() })
    .from(organizationMembers)
    .where(eq(organizationMembers.organizationId, organizationId));
  const [invites] = await db
    .select({ value: count() })
    .from(organizationInvites)
    .where(
      and(
        eq(organizationInvites.organizationId, organizationId),
        isNull(organizationInvites.acceptedAt),
        gte(organizationInvites.expiresAt, now),
      ),
    );
  return (members?.value ?? 0) + (invites?.value ?? 0);
}

export async function assertTeamMemberCap(organizationId: string): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.maxTeamMembers)) return;
  const current = await countTeamSeats(organizationId);
  if (!isWithinLimit(current, limits.maxTeamMembers)) {
    throw new PlanLimitError(
      `Your plan allows up to ${limits.maxTeamMembers} team members (including pending invites). Upgrade to invite more.`,
      "maxTeamMembers",
    );
  }
}

export async function assertProviderCap(organizationId: string): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.maxConnectedProviders)) return;
  const db = getDb();
  const [providers] = await db
    .select({ value: count() })
    .from(emailProviders)
    .where(eq(emailProviders.organizationId, organizationId));
  if (!isWithinLimit(providers?.value ?? 0, limits.maxConnectedProviders)) {
    throw new PlanLimitError(
      `Your plan allows up to ${limits.maxConnectedProviders} connected email providers. Upgrade to connect more.`,
      "maxConnectedProviders",
    );
  }
}

export async function assertRoutingRuleCap(organizationId: string): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.maxRoutingRules)) return;
  const db = getDb();
  const [rules] = await db
    .select({ value: count() })
    .from(routingRules)
    .where(eq(routingRules.organizationId, organizationId));
  if (!isWithinLimit(rules?.value ?? 0, limits.maxRoutingRules)) {
    throw new PlanLimitError(
      `Your plan allows up to ${limits.maxRoutingRules} routing rules. Upgrade for unlimited rules.`,
      "maxRoutingRules",
    );
  }
}

export async function assertSendingDomainCap(organizationId: string): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.maxVerifiedDomains)) return;
  const db = getDb();
  const [domains] = await db
    .select({ value: count() })
    .from(sendingDomains)
    .where(eq(sendingDomains.organizationId, organizationId));
  if (!isWithinLimit(domains?.value ?? 0, limits.maxVerifiedDomains)) {
    throw new PlanLimitError(
      `Your plan allows up to ${limits.maxVerifiedDomains} sending domains. Upgrade to register more.`,
      "maxVerifiedDomains",
    );
  }
}

export async function assertRecipientProfileCap(organizationId: string): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.maxRecipientProfiles)) return;
  const db = getDb();
  const [profiles] = await db
    .select({ value: count() })
    .from(recipientProfiles)
    .where(eq(recipientProfiles.organizationId, organizationId));
  if (!isWithinLimit(profiles?.value ?? 0, limits.maxRecipientProfiles)) {
    throw new PlanLimitError(
      `Your plan allows up to ${limits.maxRecipientProfiles} recipient profiles. Upgrade to create more.`,
      "maxRecipientProfiles",
    );
  }
}

export async function getLogRetentionCutoff(organizationId: string): Promise<string | null> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.logRetentionDays)) return null;
  return new Date(Date.now() - limits.logRetentionDays * MILLISECONDS_PER_DAY).toISOString();
}

export async function assertAuditLogAccess(organizationId: string): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (!limits.auditLogAccess) {
    throw new PlanLimitError(
      "Your plan does not include audit log access. Upgrade to Pro.",
      "auditLogAccess",
    );
  }
}

export async function assertScheduledEmailCap(
  organizationId: string,
  injectedDb?: D1Db,
): Promise<void> {
  const db = injectedDb ?? getDb();
  const limits = await getOrgPlanLimitsWithDb(db, organizationId);
  if (isUnlimited(limits.maxPendingScheduledEmails)) return;
  const [pending] = await db
    .select({ value: count() })
    .from(emailMessages)
    .where(
      and(eq(emailMessages.organizationId, organizationId), eq(emailMessages.status, "scheduled")),
    );
  if (!isWithinLimit(pending?.value ?? 0, limits.maxPendingScheduledEmails)) {
    throw new PlanLimitError(
      `Your plan allows up to ${limits.maxPendingScheduledEmails} pending scheduled emails. Upgrade to schedule more.`,
      "maxPendingScheduledEmails",
    );
  }
}

export async function assertScheduleHorizon(
  organizationId: string,
  scheduledAt: string,
  injectedDb?: D1Db,
): Promise<void> {
  const db = injectedDb ?? getDb();
  const limits = await getOrgPlanLimitsWithDb(db, organizationId);
  const now = new Date();
  const requested = new Date(scheduledAt);
  const minFuture = new Date(now.getTime() + 60 * 1000);
  if (requested <= minFuture) {
    throw new PlanLimitError(
      "Scheduled time must be at least 60 seconds in the future.",
      "maxScheduleHorizonDays",
    );
  }
  if (isUnlimited(limits.maxScheduleHorizonDays)) return;
  const horizonEnd = new Date(now.getTime() + limits.maxScheduleHorizonDays * 24 * 60 * 60 * 1000);
  if (requested > horizonEnd) {
    throw new PlanLimitError(
      `Your plan allows scheduling up to ${limits.maxScheduleHorizonDays} days in advance. The requested date exceeds this limit.`,
      "maxScheduleHorizonDays",
    );
  }
}
