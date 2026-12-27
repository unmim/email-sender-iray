/**
 * Usage ledger accumulation — the only place that adds a delivered email to
 * an organization's ledger.
 *
 * The ledger stores micro-USD as TEXT, so the accumulation is done with
 * explicit 64-bit integer arithmetic inside SQLite (`CAST(... AS INTEGER)`)
 * instead of converting the amount to a JavaScript number. A number would
 * silently lose precision above 2^53 micros; the SQL path stays exact up to
 * the SQLite integer limit (2^63-1).
 *
 * The cost column is an estimate of what the upstream providers charge ESIray.
 * It is never the amount a customer is billed: ESIray bills the monthly plan
 * price only, and every plan has a hard monthly email cap.
 */

import { sql } from "drizzle-orm";
import { usageLedger } from "./db/schema";
import { resolvePlanEntitlement } from "./plan-entitlement";
import type { D1Db } from "./db/d1-client";

interface UsageLedgerPeriod {
  periodStart: string;
  periodEnd: string;
}

function usageLedgerPeriod(now: Date): UsageLedgerPeriod {
  return {
    periodStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString(),
    periodEnd: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString(),
  };
}

/**
 * Adds delivered emails (and their estimated cost) to the organization's
 * ledger for the given period. The first send creates the row; later sends
 * update it atomically.
 *
 * `emailCount` is the number of recipients the delivery covered: a message to
 * 50 recipients consumes 50 units of the plan's included volume, because
 * providers bill (and the plan counts) per recipient. `costMicros` is the
 * total estimated cost of those deliveries.
 */
export async function recordDeliveredEmail(
  db: D1Db,
  organizationId: string,
  costMicros: string,
  emailCount: number,
  now: Date,
): Promise<void> {
  const { periodStart, periodEnd } = usageLedgerPeriod(now);
  const nowIso = now.toISOString();
  const cost = BigInt(costMicros).toString();
  const count = Math.max(0, Math.floor(emailCount));

  const entitlement = await resolvePlanEntitlement(db, organizationId);
  const includedVolume = entitlement.includedVolume;

  await db
    .insert(usageLedger)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      periodStart,
      periodEnd,
      emailsSent: count,
      totalCostMicros: cost,
      planIncludedVolume: includedVolume,
      overageCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: [usageLedger.organizationId, usageLedger.periodStart],
      set: {
        emailsSent: sql`${usageLedger.emailsSent} + ${count}`,
        totalCostMicros: sql`(CAST(${usageLedger.totalCostMicros} AS INTEGER) + CAST(${cost} AS INTEGER))`,
        planIncludedVolume: includedVolume,
        overageCount: sql`MAX(${usageLedger.emailsSent} + ${count} - ${usageLedger.planIncludedVolume}, 0)`,
        updatedAt: nowIso,
      },
    });
}
