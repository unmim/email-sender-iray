/**
 * Monthly data-retention purge for the jobs Worker cron.
 *
 * Retention is a per-plan limit (`logRetentionDays` in plan features,
 * Free = 14 days, Enterprise = unlimited). Reads already filter by the
 * retention cutoff (F2.6); this job is the enforcement half: it hard-deletes
 * expired org-scoped rows. Provider events, send attempts, and audit logs
 * attached to expired messages follow via ON DELETE CASCADE.
 *
 * Only organizations holding at least one message older than the SHORTEST
 * retention (Free tier) are examined, so empty/young orgs cost nothing.
 */

import type { D1Db } from "../db/d1-client";
import { emailMessages, rateLimits, webhookDeliveries } from "../db/schema";
import { and, eq, lt, lte } from "drizzle-orm";
import { resolvePlanEntitlement } from "../plan-entitlement";
import { FREE_PLAN_LIMITS, isUnlimited, parsePlanFeatures } from "../plan-limits";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Expired rate-limit rows are inert (a new window index is computed for
 * every new window), so they are deleted as soon as they are found; this
 * grace only keeps the most recently expired rows around for diagnosis.
 */
const RATE_LIMIT_PURGE_GRACE_SECONDS = 60 * 60;

export interface RetentionPurgeSummary {
  orgsExamined: number;
  messagesDeleted: number;
  deliveriesDeleted: number;
  rateLimitWindowsDeleted: number;
}

export async function retentionCutoffForOrg(
  db: D1Db,
  organizationId: string,
  now: number = Date.now(),
): Promise<string | null> {
  const entitlement = await resolvePlanEntitlement(db, organizationId);
  const limits = parsePlanFeatures(entitlement.plan.features);
  if (isUnlimited(limits.logRetentionDays)) return null;
  return new Date(now - limits.logRetentionDays * MILLISECONDS_PER_DAY).toISOString();
}

export async function purgeExpiredMessages(
  db: D1Db,
  now: number = Date.now(),
): Promise<RetentionPurgeSummary> {
  const oldestKeptByAnyTier = new Date(
    now - FREE_PLAN_LIMITS.logRetentionDays * MILLISECONDS_PER_DAY,
  ).toISOString();

  const stale = await db
    .selectDistinct({ organizationId: emailMessages.organizationId })
    .from(emailMessages)
    .where(lt(emailMessages.createdAt, oldestKeptByAnyTier));

  const staleDeliveryOrgs = await db
    .selectDistinct({ organizationId: webhookDeliveries.organizationId })
    .from(webhookDeliveries)
    .where(lt(webhookDeliveries.createdAt, oldestKeptByAnyTier));

  const organizationIds = new Set<string>([
    ...stale.map((row) => row.organizationId),
    ...staleDeliveryOrgs.map((row) => row.organizationId),
  ]);

  let messagesDeleted = 0;
  let deliveriesDeleted = 0;
  for (const organizationId of organizationIds) {
    const cutoff = await retentionCutoffForOrg(db, organizationId, now);
    if (!cutoff) continue;
    const deleted = await db
      .delete(emailMessages)
      .where(
        and(eq(emailMessages.organizationId, organizationId), lt(emailMessages.createdAt, cutoff)),
      )
      .returning({ id: emailMessages.id });
    messagesDeleted += deleted.length;

    const deletedDeliveries = await db
      .delete(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.organizationId, organizationId),
          lt(webhookDeliveries.createdAt, cutoff),
        ),
      )
      .returning({ id: webhookDeliveries.id });
    deliveriesDeleted += deletedDeliveries.length;
  }

  const expiredBefore = Math.floor(now / 1000) - RATE_LIMIT_PURGE_GRACE_SECONDS;
  const staleWindows = await db
    .delete(rateLimits)
    .where(lte(rateLimits.expiresAt, expiredBefore))
    .returning({ key: rateLimits.key });

  return {
    orgsExamined: organizationIds.size,
    messagesDeleted,
    deliveriesDeleted,
    rateLimitWindowsDeleted: staleWindows.length,
  };
}
