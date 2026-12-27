/**
 * Recurring-schedule plan limits (S3.4).
 *
 * Two entitlement keys gate recurring schedules:
 * - `maxActiveRecurringSchedules` — how many `active` schedules an organization may have.
 * - `minRecurringIntervalMinutes` — the frequency floor: the shortest allowed gap between
 *   two consecutive runs. `0` means recurring schedules are not included in the plan.
 *
 * Both are enforced when a schedule becomes active (create / update / resume) and the
 * frequency floor is re-checked at execution, because a plan downgrade must not let an
 * existing schedule keep firing faster than the current plan allows.
 */

import { getDb } from "@/lib/db/db";
import { emailSchedules } from "@/lib/db/schema";
import { and, count, eq } from "drizzle-orm";
import { PlanLimitError } from "@/domain/errors";
import { getNextRunTimes } from "@/lib/cron";
import { getOrgPlanLimits, isUnlimited, isWithinLimit, type PlanLimits } from "./plan-limits";

const MILLISECONDS_PER_MINUTE = 60_000;
const CRON_INTERVAL_SAMPLES = 4;

/**
 * The shortest gap (in minutes) between two consecutive runs of a cron expression.
 *
 * Returns `null` when the expression resolves to fewer than two runs — i.e. it
 * can never fire at all (`0 0 30 2 *`). Such a cadence is unreachable, so the
 * callers treat `null` as "nothing to check against the floor".
 */
export function getMinimumCronIntervalMinutes(
  cronExpression: string,
  timeZone: string,
  from: Date = new Date(),
): number | null {
  const runs = getNextRunTimes(cronExpression, from, CRON_INTERVAL_SAMPLES, timeZone);
  let minimum = Number.POSITIVE_INFINITY;
  let previous: Date | undefined;

  for (const run of runs) {
    if (previous) {
      const gapMinutes = (run.getTime() - previous.getTime()) / MILLISECONDS_PER_MINUTE;
      if (gapMinutes < minimum) minimum = gapMinutes;
    }
    previous = run;
  }

  return Number.isFinite(minimum) ? Math.round(minimum) : null;
}

export async function assertActiveRecurringScheduleCap(organizationId: string): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.maxActiveRecurringSchedules)) return;
  if (limits.maxActiveRecurringSchedules <= 0) {
    throw new PlanLimitError(
      "Your plan does not include recurring email schedules. Upgrade to create one.",
      "maxActiveRecurringSchedules",
    );
  }

  const db = getDb();
  const [active] = await db
    .select({ value: count() })
    .from(emailSchedules)
    .where(
      and(eq(emailSchedules.organizationId, organizationId), eq(emailSchedules.status, "active")),
    );

  if (!isWithinLimit(active?.value ?? 0, limits.maxActiveRecurringSchedules)) {
    throw new PlanLimitError(
      `Your plan allows up to ${limits.maxActiveRecurringSchedules} active recurring schedules. Pause or delete one, or upgrade to run more.`,
      "maxActiveRecurringSchedules",
    );
  }
}

export async function assertRecurringInterval(
  organizationId: string,
  cronExpression: string,
  timeZone: string,
): Promise<void> {
  const limits = await getOrgPlanLimits(organizationId);
  if (isUnlimited(limits.minRecurringIntervalMinutes)) return;
  if (limits.minRecurringIntervalMinutes <= 0) {
    throw new PlanLimitError(
      "Your plan does not include recurring email schedules. Upgrade to create one.",
      "minRecurringIntervalMinutes",
    );
  }

  const minimum = getMinimumCronIntervalMinutes(cronExpression, timeZone);
  if (minimum === null) return;

  if (minimum < limits.minRecurringIntervalMinutes) {
    throw new PlanLimitError(
      `Your plan allows recurring schedules at most every ${limits.minRecurringIntervalMinutes} minutes. This schedule runs every ${minimum} minutes. Upgrade to run more often.`,
      "minRecurringIntervalMinutes",
    );
  }
}

/**
 * Execution-time re-check of the recurring entitlements.
 *
 * A plan that does not include recurring schedules at all fails closed. An
 * organization that is merely *over* a reduced cap keeps its existing schedules
 * running (downgrade policy: existing work is never cancelled silently), but a
 * cadence that is now below the plan's floor stops with an actionable error so
 * it cannot keep bypassing the limit.
 */
export function recurringPlanFailure(
  limits: PlanLimits,
  cronExpression: string,
  timeZone: string,
): string | null {
  const capIncluded =
    isUnlimited(limits.maxActiveRecurringSchedules) || limits.maxActiveRecurringSchedules > 0;
  const intervalIncluded =
    isUnlimited(limits.minRecurringIntervalMinutes) || limits.minRecurringIntervalMinutes > 0;

  if (!capIncluded || !intervalIncluded) {
    return "Your plan no longer includes recurring email schedules. Upgrade to resume sending, then resume this schedule.";
  }

  if (isUnlimited(limits.minRecurringIntervalMinutes)) return null;

  const intervalMinutes = getMinimumCronIntervalMinutes(cronExpression, timeZone);
  if (intervalMinutes === null) return null;

  if (intervalMinutes < limits.minRecurringIntervalMinutes) {
    return `Your plan allows recurring schedules at most every ${limits.minRecurringIntervalMinutes} minutes, but this schedule runs every ${intervalMinutes} minutes. Adjust the cadence or upgrade, then resume this schedule.`;
  }

  return null;
}
