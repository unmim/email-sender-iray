import { and, eq, inArray, sql } from "drizzle-orm";
import { chunkForQuery } from "./db/query-chunk";
import { rateLimits } from "./db/schema";
import type { D1Db } from "./db/d1-client";

const SECONDS_PER_DAY = 86_400;
const KEY_PREFIX = "provider-quota";

export interface ProviderQuotaWindow {
  key: string;
  windowStart: number;
  expiresAt: number;
  limit: number;
  window: "day" | "month";
}

export interface ProviderQuotaWindows {
  day: ProviderQuotaWindow | null;
  month: ProviderQuotaWindow | null;
}

export type ProviderQuotaReservation =
  | { allowed: true; windows: ProviderQuotaWindow[] }
  | {
      allowed: false;
      window: "day" | "month";
      used: number;
      limit: number;
      resetsAt: string;
    };

export interface ProviderQuotaUsage {
  dayUsed: number;
  monthUsed: number;
}

export interface ProviderQuotaInput {
  organizationId: string;
  providerId: string;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  now?: number;
}

export function providerQuotaDayIndex(now: number): number {
  return Math.floor(now / 1000 / SECONDS_PER_DAY);
}

export function providerQuotaMonthIndex(now: number): number {
  const date = new Date(now);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

export function buildProviderQuotaWindows({
  organizationId,
  providerId,
  dailyLimit,
  monthlyLimit,
  now = Date.now(),
}: ProviderQuotaInput): ProviderQuotaWindows {
  const dayIndex = providerQuotaDayIndex(now);
  const monthIndex = providerQuotaMonthIndex(now);
  const base = `${KEY_PREFIX}:${organizationId}:${providerId}`;

  return {
    day:
      dailyLimit === null
        ? null
        : {
            key: `${base}:day:${dayIndex}`,
            windowStart: dayIndex,
            expiresAt: (dayIndex + 1) * SECONDS_PER_DAY,
            limit: dailyLimit,
            window: "day",
          },
    month:
      monthlyLimit === null
        ? null
        : {
            key: `${base}:month:${monthIndex}`,
            windowStart: monthIndex,
            expiresAt: providerQuotaMonthEnd(now),
            limit: monthlyLimit,
            window: "month",
          },
  };
}

function providerQuotaMonthEnd(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000;
}

/**
 * Reserves one email against every configured window of a connection.
 *
 * The reservation is the atomic `count = count + 1` upsert (one statement per
 * window) and is only granted while the post-increment value stays within the
 * limit, so concurrent sends can never exceed it. A denied or partially
 * granted reservation is released again immediately, which keeps a failed
 * attempt from burning quota at the cost of one compensating write on the
 * (rare) denial path.
 */
export async function reserveProviderQuota(
  db: D1Db,
  windows: ProviderQuotaWindows,
  now: number = Date.now(),
): Promise<ProviderQuotaReservation> {
  const reserved: ProviderQuotaWindow[] = [];
  const nowIso = new Date(now).toISOString();

  for (const window of [windows.day, windows.month]) {
    if (!window) continue;
    const [row] = await db
      .insert(rateLimits)
      .values({
        key: window.key,
        windowStart: window.windowStart,
        count: 1,
        expiresAt: window.expiresAt,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: [rateLimits.key, rateLimits.windowStart],
        set: {
          count: sql`${rateLimits.count} + 1`,
          expiresAt: window.expiresAt,
          updatedAt: nowIso,
        },
      })
      .returning({ count: rateLimits.count });

    reserved.push(window);
    const count = row?.count ?? 1;
    if (count > window.limit) {
      await releaseProviderQuota(db, reserved, now);
      return {
        allowed: false,
        window: window.window,
        used: Math.min(count, window.limit),
        limit: window.limit,
        resetsAt: new Date(window.expiresAt * 1000).toISOString(),
      };
    }
  }

  return { allowed: true, windows: reserved };
}

export async function releaseProviderQuota(
  db: D1Db,
  windows: ProviderQuotaWindow[],
  now: number = Date.now(),
): Promise<void> {
  if (windows.length === 0) return;
  const nowIso = new Date(now).toISOString();

  for (const window of windows) {
    await db
      .update(rateLimits)
      .set({
        count: sql`CASE WHEN ${rateLimits.count} > 0 THEN ${rateLimits.count} - 1 ELSE 0 END`,
        updatedAt: nowIso,
      })
      .where(and(eq(rateLimits.key, window.key), eq(rateLimits.windowStart, window.windowStart)));
  }
}

export async function getProviderQuotaUsage(
  db: D1Db,
  organizationId: string,
  providerIds: string[],
  now: number = Date.now(),
): Promise<Record<string, ProviderQuotaUsage>> {
  const usage: Record<string, ProviderQuotaUsage> = {};
  for (const providerId of providerIds) {
    usage[providerId] = { dayUsed: 0, monthUsed: 0 };
  }
  if (providerIds.length === 0) return usage;

  const dayIndex = providerQuotaDayIndex(now);
  const monthIndex = providerQuotaMonthIndex(now);
  const keys: string[] = [];
  const keyOwners = new Map<string, { providerId: string; window: "day" | "month" }>();
  for (const providerId of providerIds) {
    const base = `${KEY_PREFIX}:${organizationId}:${providerId}`;
    const dayKey = `${base}:day:${dayIndex}`;
    const monthKey = `${base}:month:${monthIndex}`;
    keys.push(dayKey, monthKey);
    keyOwners.set(dayKey, { providerId, window: "day" });
    keyOwners.set(monthKey, { providerId, window: "month" });
  }

  const rows: Array<{ key: string; count: number }> = [];
  for (const group of chunkForQuery(keys)) {
    const chunkRows = await db
      .select({ key: rateLimits.key, count: rateLimits.count })
      .from(rateLimits)
      .where(inArray(rateLimits.key, group));
    rows.push(...chunkRows);
  }

  for (const row of rows) {
    const owner = keyOwners.get(row.key);
    const entry = owner ? usage[owner.providerId] : undefined;
    if (!owner || !entry) continue;
    if (owner.window === "day") entry.dayUsed = row.count;
    else entry.monthUsed = row.count;
  }

  return usage;
}

export function describeQuotaDenial(
  providerName: string,
  denial: Extract<ProviderQuotaReservation, { allowed: false }>,
): string {
  const label = denial.window === "day" ? "Daily" : "Monthly";
  return `${label} send limit of ${denial.limit} emails reached for ${providerName} — resets at ${denial.resetsAt}`;
}
