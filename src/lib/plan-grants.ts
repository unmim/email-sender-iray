/**
 * Manual plan grants — operator-issued entitlements that are never billed.
 *
 * A grant is a row in `plan_grants`. It carries NO Paddle identifiers, so no
 * Paddle code path can attach a charge to it: a charge is only ever attached
 * to an organization with an active subscription, and a granted organization
 * has none. Revoking a grant returns the organization to the Free tier.
 *
 * This module is jobs-safe: no React, no Next.js imports, relative paths only.
 */

import { and, desc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { organizations, planGrants, plans } from "./db/schema";
import type { Organization, Plan, PlanGrant } from "./db/schema";
import type { D1Db } from "./db/d1-client";
import { ConflictError, NotFoundError, ValidationError } from "../domain/errors";
import { isGrantablePlanSlug } from "./plans-data";

export interface ActiveGrantForOrg {
  grant: PlanGrant;
  plan: Plan;
}

export interface GrantListEntry {
  grant: PlanGrant;
  plan: Plan;
  organization: Organization;
}

export interface GrantPlanInput {
  organizationId: string;
  planSlug: string;
  actorUserId: string;
  reason: string | null;
  startsAt: string;
  endsAt: string | null;
}

export interface GrantPlanResult {
  grant: PlanGrant;
  plan: Plan;
  revokedGrantIds: string[];
}

export interface ListGrantsOptions {
  organizationId?: string;
  limit?: number;
}

const DEFAULT_GRANT_LIST_LIMIT = 50;

/**
 * A grant is active while it is not revoked, has already started, and has not
 * passed its end date.
 */
export function isGrantActive(
  grant: Pick<PlanGrant, "startsAt" | "endsAt" | "revokedAt">,
  now: Date = new Date(),
): boolean {
  if (grant.revokedAt !== null) return false;

  const startsAt = Date.parse(grant.startsAt);
  if (Number.isNaN(startsAt)) return false;
  if (startsAt > now.getTime()) return false;

  if (grant.endsAt !== null) {
    const endsAt = Date.parse(grant.endsAt);
    if (Number.isNaN(endsAt)) return false;
    if (endsAt <= now.getTime()) return false;
  }

  return true;
}

/**
 * Parses an operator-entered end date (`YYYY-MM-DD`) into the last
 * millisecond of that UTC day. Past or malformed dates are rejected.
 */
export function parseGrantEndDate(input: string, now: Date = new Date()): string {
  const trimmed = input.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new ValidationError("End date must use the YYYY-MM-DD format");
  }

  const endOfDay = new Date(`${trimmed}T23:59:59.999Z`);
  if (Number.isNaN(endOfDay.getTime()) || endOfDay.toISOString().slice(0, 10) !== trimmed) {
    throw new ValidationError("End date is not a valid calendar date");
  }
  if (endOfDay.getTime() <= now.getTime()) {
    throw new ValidationError("End date must be in the future");
  }

  return endOfDay.toISOString();
}

/**
 * The organization's grant that currently applies: not revoked, started, and
 * not expired.
 */
export async function fetchActiveGrantForOrg(
  db: D1Db,
  organizationId: string,
  now: Date = new Date(),
): Promise<ActiveGrantForOrg | null> {
  const nowIso = now.toISOString();
  const [row] = await db
    .select({ grant: planGrants, plan: plans })
    .from(planGrants)
    .innerJoin(plans, eq(planGrants.planId, plans.id))
    .where(
      and(
        eq(planGrants.organizationId, organizationId),
        isNull(planGrants.revokedAt),
        lte(planGrants.startsAt, nowIso),
        or(isNull(planGrants.endsAt), gt(planGrants.endsAt, nowIso)),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function listGrants(
  db: D1Db,
  options: ListGrantsOptions = {},
): Promise<GrantListEntry[]> {
  const conditions = options.organizationId
    ? [eq(planGrants.organizationId, options.organizationId)]
    : [];

  const rows = await db
    .select({ grant: planGrants, plan: plans, organization: organizations })
    .from(planGrants)
    .innerJoin(plans, eq(planGrants.planId, plans.id))
    .innerJoin(organizations, eq(planGrants.organizationId, organizations.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(planGrants.createdAt))
    .limit(options.limit ?? DEFAULT_GRANT_LIST_LIMIT);

  return rows;
}

/**
 * Issues a manual grant. Any previous grant for the organization is revoked
 * in the same atomic D1 batch, so an organization never has two live grants.
 */
export async function grantPlan(db: D1Db, input: GrantPlanInput): Promise<GrantPlanResult> {
  if (!isGrantablePlanSlug(input.planSlug)) {
    throw new ValidationError(`Plan '${input.planSlug}' cannot be granted manually`);
  }

  const [plan] = await db.select().from(plans).where(eq(plans.slug, input.planSlug)).limit(1);
  if (!plan) {
    throw new NotFoundError("Plan", input.planSlug);
  }

  const nowIso = input.startsAt;
  const grantId = crypto.randomUUID();

  const results = await db.batch([
    db
      .update(planGrants)
      .set({
        revokedAt: nowIso,
        revokedByUserId: input.actorUserId,
        updatedAt: nowIso,
      })
      .where(and(eq(planGrants.organizationId, input.organizationId), isNull(planGrants.revokedAt)))
      .returning({ id: planGrants.id }),
    db
      .insert(planGrants)
      .values({
        id: grantId,
        organizationId: input.organizationId,
        planId: plan.id,
        grantedByUserId: input.actorUserId,
        reason: input.reason,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning(),
  ]);

  const revokedRows = results[0] ?? [];
  const insertedRows = results[1] ?? [];
  const grant = insertedRows[0];
  if (!grant) {
    throw new Error("Plan grant insert did not return a row");
  }

  return {
    grant,
    plan,
    revokedGrantIds: revokedRows.map((row) => row.id),
  };
}

/**
 * Revokes a live grant. The organization falls back to its next entitlement
 * (a paid subscription if one exists, otherwise Free).
 */
export async function revokePlanGrant(
  db: D1Db,
  grantId: string,
  actorUserId: string,
  now: Date = new Date(),
): Promise<PlanGrant> {
  const [existing] = await db.select().from(planGrants).where(eq(planGrants.id, grantId)).limit(1);
  if (!existing) {
    throw new NotFoundError("Plan grant", grantId);
  }
  if (existing.revokedAt !== null) {
    throw new ConflictError("Plan grant is already revoked");
  }

  const nowIso = now.toISOString();
  const [revoked] = await db
    .update(planGrants)
    .set({ revokedAt: nowIso, revokedByUserId: actorUserId, updatedAt: nowIso })
    .where(and(eq(planGrants.id, grantId), isNull(planGrants.revokedAt)))
    .returning();

  if (!revoked) {
    throw new ConflictError("Plan grant is already revoked");
  }

  return revoked;
}
