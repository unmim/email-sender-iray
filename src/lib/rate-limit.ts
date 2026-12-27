import { getDb } from "@/lib/db/db";
import { rateLimits } from "@/lib/db/schema";
import { sql } from "drizzle-orm";

const RATE_LIMIT_MAX_REQUESTS = 100;
const RATE_WINDOW_SECONDS = 60;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimitWindowOptions {
  limit: number;
  windowSeconds: number;
}

interface RateLimitEntry {
  count: number;
  windowStart: number;
}

interface RateLimitGlobal {
  __esirayRateLimit?: Map<string, RateLimitEntry>;
}

function getEntries(): Map<string, RateLimitEntry> {
  const scope = globalThis as typeof globalThis & RateLimitGlobal;
  scope.__esirayRateLimit ??= new Map();
  return scope.__esirayRateLimit;
}

function checkMemoryRateLimit(
  key: string,
  now: number,
  limit: number,
  windowSeconds: number,
): RateLimitResult {
  const windowStart = now - (now % (windowSeconds * 1000));
  const entry = getEntries().get(key);
  if (!entry || entry.windowStart !== windowStart || entry.count >= limit) {
    if (entry && entry.windowStart === windowStart && entry.count >= limit) {
      const remainingMs = entry.windowStart + windowSeconds * 1000 - now;
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
      };
    }
    const fresh = { count: 1, windowStart };
    getEntries().set(key, fresh);
    return {
      allowed: true,
      limit,
      remaining: limit - 1,
      retryAfterSeconds: 0,
    };
  }

  entry.count += 1;
  return {
    allowed: true,
    limit,
    remaining: limit - entry.count,
    retryAfterSeconds: 0,
  };
}

/**
 * Parameterized global fixed-window rate limit.
 *
 * Authoritative state lives in the `rate_limits` D1 table (one atomic
 * upsert per check — the returned count is the post-increment value, so
 * parallel requests cannot bypass the limit), with the per-isolate
 * in-memory map kept only as a degraded fallback when D1 is unreachable.
 * Every row stores `expiresAt` (window end in epoch seconds) alongside the
 * window index, because `window_start` scales with `windowSeconds` and
 * therefore cannot be compared across differently scoped keys. Stale rows
 * are deleted by the monthly retention purge on that scale-independent
 * expiry (see src/lib/billing/retention-purge.ts).
 */
export async function checkRateLimitWindow(
  key: string,
  options: RateLimitWindowOptions,
  now: number = Date.now(),
): Promise<RateLimitResult> {
  const { limit, windowSeconds } = options;
  const windowStart = Math.floor(now / 1000 / windowSeconds);
  const expiresAt = windowStart * windowSeconds + windowSeconds;
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil(((windowStart + 1) * windowSeconds * 1000 - now) / 1000),
  );

  try {
    const db = getDb();
    const [row] = await db
      .insert(rateLimits)
      .values({
        key,
        windowStart,
        count: 1,
        expiresAt,
        updatedAt: new Date(now).toISOString(),
      })
      .onConflictDoUpdate({
        target: [rateLimits.key, rateLimits.windowStart],
        set: {
          count: sql`${rateLimits.count} + 1`,
          expiresAt,
          updatedAt: new Date(now).toISOString(),
        },
      })
      .returning({ count: rateLimits.count });

    const count = row?.count ?? 1;
    if (count > limit) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfterSeconds,
      };
    }
    return {
      allowed: true,
      limit,
      remaining: limit - count,
      retryAfterSeconds: 0,
    };
  } catch {
    return checkMemoryRateLimit(key, now, limit, windowSeconds);
  }
}

/**
 * Global fixed-window rate limit: 100 requests per minute per API key.
 */
export async function checkRateLimit(
  key: string,
  now: number = Date.now(),
): Promise<RateLimitResult> {
  return checkRateLimitWindow(
    key,
    { limit: RATE_LIMIT_MAX_REQUESTS, windowSeconds: RATE_WINDOW_SECONDS },
    now,
  );
}

export function resetRateLimit(): void {
  getEntries().clear();
}

export function rateLimitEntryCount(): number {
  return getEntries().size;
}
