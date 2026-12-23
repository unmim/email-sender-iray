import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { rateLimits } from "@/lib/db/schema";
import {
  checkRateLimit,
  checkRateLimitWindow,
  resetRateLimit,
  rateLimitEntryCount,
} from "@/lib/rate-limit";

const mockedGetDb = vi.mocked(getDb);

const KEY = "ak_test_rate_001";
const T0 = 1_000_000;

interface CapturedInsert {
  values: ReturnType<typeof vi.fn>;
  onConflictDoUpdate: ReturnType<typeof vi.fn>;
  returning: ReturnType<typeof vi.fn>;
}

function installD1(count: number): CapturedInsert {
  const returning = vi.fn().mockResolvedValue([{ count }]);
  const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
  const values = vi.fn().mockReturnValue({ onConflictDoUpdate });
  mockedGetDb.mockReturnValue({
    insert: vi.fn().mockReturnValue({ values }),
  } as unknown as ReturnType<typeof getDb>);
  return { values, onConflictDoUpdate, returning };
}

describe("checkRateLimit (D1 authoritative path)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimit();
  });

  it("allows the request and reports remaining quota from the D1 counter", async () => {
    installD1(1);

    const result = await checkRateLimit(KEY, T0);

    expect(result).toEqual({
      allowed: true,
      limit: 100,
      remaining: 99,
      retryAfterSeconds: 0,
    });
  });

  it("blocks the 101st request within the same window with retry-after", async () => {
    installD1(101);

    const result = await checkRateLimit(KEY, T0);

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBe(20);
  });

  it("rounds retry-after up to the next whole second", async () => {
    installD1(101);

    const result = await checkRateLimit(KEY, T0 + 1_500);

    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(19);
  });

  it("reports zero remaining exactly at the limit", async () => {
    installD1(100);

    const result = await checkRateLimit(KEY, T0);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(0);
  });

  it("scopes windows per key", async () => {
    installD1(1);

    await checkRateLimit("key-a", T0);
    const db = mockedGetDb.mock.results[0]?.value as {
      insert: ReturnType<typeof vi.fn>;
    };
    expect(db.insert).toHaveBeenCalled();
  });

  it("returns the count column from the upsert", async () => {
    const { returning } = installD1(1);

    await checkRateLimit(KEY, T0);

    expect(returning).toHaveBeenCalledWith({ count: expect.anything() });
  });

  it("falls back to a count of one when the upsert returns no row", async () => {
    const { returning } = installD1(1);
    returning.mockResolvedValue([]);

    const first = await checkRateLimit(KEY, T0);
    const second = await checkRateLimit(KEY, T0);

    expect(first).toEqual({
      allowed: true,
      limit: 100,
      remaining: 99,
      retryAfterSeconds: 0,
    });
    expect(second).toEqual(first);
    expect(rateLimitEntryCount()).toBe(0);
  });

  it("increments the stored counter atomically on conflict", async () => {
    const { onConflictDoUpdate } = installD1(1);

    await checkRateLimit(KEY, T0);

    const set = (onConflictDoUpdate.mock.calls[0]?.[0] as { set: { count: unknown } }).set;
    const chunks = (set.count as { queryChunks: Array<{ name?: string; value?: unknown }> })
      .queryChunks;
    const sqlText = chunks
      .flatMap((chunk) => (Array.isArray(chunk.value) ? chunk.value : []))
      .filter((value): value is string => typeof value === "string")
      .join("");
    expect(chunks.some((chunk) => chunk.name === "count")).toBe(true);
    expect(sqlText).toContain("+ 1");
  });
});

describe("checkRateLimit (in-memory degraded fallback)", () => {
  const F0 = 960_000;

  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimit();
    mockedGetDb.mockImplementation(() => {
      throw new Error("D1 unavailable");
    });
  });

  it("allows requests up to the 100-per-minute limit", async () => {
    for (let i = 0; i < 100; i++) {
      const result = await checkRateLimit(KEY, F0);
      expect(result.allowed).toBe(true);
      expect(result.limit).toBe(100);
      expect(result.remaining).toBe(99 - i);
      expect(result.retryAfterSeconds).toBe(0);
    }
  });

  it("blocks the 101st request within the same window", async () => {
    for (let i = 0; i < 100; i++) {
      await checkRateLimit(KEY, F0);
    }

    const blocked = await checkRateLimit(KEY, F0);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(60);
  });

  it("tracks each key independently", async () => {
    for (let i = 0; i < 100; i++) {
      await checkRateLimit("key-a", F0);
    }

    expect((await checkRateLimit("key-a", F0)).allowed).toBe(false);
    expect((await checkRateLimit("key-b", F0)).allowed).toBe(true);
  });

  it("resets the count when an in-memory window rolls over", async () => {
    const options = { limit: 2, windowSeconds: 60 };

    const first = await checkRateLimitWindow(KEY, options, F0 + 123);
    expect(first.remaining).toBe(1);

    const nextWindow = await checkRateLimitWindow(KEY, options, F0 + 60_000 + 123);
    expect(nextWindow.remaining).toBe(1);
  });

  it("computes in-memory retry-after from the fixed window end", async () => {
    const options = { limit: 1, windowSeconds: 60 };

    await checkRateLimitWindow(KEY, options, F0 + 59_900);
    const blocked = await checkRateLimitWindow(KEY, options, F0 + 59_900);

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
  });

  it("starts a fresh window after 60 seconds", async () => {
    for (let i = 0; i < 100; i++) {
      await checkRateLimit(KEY, F0);
    }
    expect((await checkRateLimit(KEY, F0)).allowed).toBe(false);

    const nextWindow = await checkRateLimit(KEY, F0 + 60_000);
    expect(nextWindow.allowed).toBe(true);
    expect(nextWindow.remaining).toBe(99);
  });

  it("clears all tracked keys on reset", async () => {
    await checkRateLimit("key-a", F0);
    await checkRateLimit("key-b", F0);
    expect(rateLimitEntryCount()).toBe(2);

    resetRateLimit();
    expect(rateLimitEntryCount()).toBe(0);
    expect((await checkRateLimit("key-a", F0)).allowed).toBe(true);
  });
});

describe("checkRateLimitWindow (parameterized window)", () => {
  const W0 = 960_000;

  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimit();
  });

  it("honors a custom limit and window on the D1 path", async () => {
    const returning = vi.fn().mockResolvedValue([{ count: 5 }]);
    const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
    mockedGetDb.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({ onConflictDoUpdate }),
      }),
    } as unknown as ReturnType<typeof getDb>);

    const result = await checkRateLimitWindow(
      "ai-daily:org_001",
      { limit: 10, windowSeconds: 86_400 },
      T0,
    );

    expect(result).toEqual({
      allowed: true,
      limit: 10,
      remaining: 5,
      retryAfterSeconds: 0,
    });
  });

  it("blocks once the post-increment counter exceeds the limit", async () => {
    const returning = vi.fn().mockResolvedValue([{ count: 11 }]);
    const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
    mockedGetDb.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({ onConflictDoUpdate }),
      }),
    } as unknown as ReturnType<typeof getDb>);

    const result = await checkRateLimitWindow(
      "ai-interval:org_001",
      { limit: 1, windowSeconds: 5 },
      T0,
    );

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("reports no remaining quota exactly at the limit", async () => {
    const returning = vi.fn().mockResolvedValue([{ count: 10 }]);
    const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
    mockedGetDb.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({ onConflictDoUpdate }),
      }),
    } as unknown as ReturnType<typeof getDb>);

    const result = await checkRateLimitWindow("k", { limit: 10, windowSeconds: 60 }, T0);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(0);
  });

  it("falls back to the in-memory limiter with the custom window when D1 is down", async () => {
    mockedGetDb.mockImplementation(() => {
      throw new Error("D1 unavailable");
    });

    for (let i = 0; i < 2; i++) {
      const result = await checkRateLimitWindow("ai", { limit: 2, windowSeconds: 5 }, W0);
      expect(result.allowed).toBe(true);
    }
    const blocked = await checkRateLimitWindow("ai", { limit: 2, windowSeconds: 5 }, W0);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(5);

    const later = await checkRateLimitWindow("ai", { limit: 2, windowSeconds: 5 }, W0 + 5_000);
    expect(later.allowed).toBe(true);
    expect(later.remaining).toBe(1);
  });

  it("keeps checkRateLimit behavior unchanged on the default 100-per-minute window", async () => {
    installD1(101);

    const result = await checkRateLimit(KEY, T0);

    expect(result.allowed).toBe(false);
    expect(result.limit).toBe(100);
  });
});

describe("checkRateLimitWindow (scale-independent expiry)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimit();
  });

  it("stores the minute-window expiry in epoch seconds alongside the window index", async () => {
    const { values, onConflictDoUpdate } = installD1(1);
    const windowStart = Math.floor(T0 / 1000 / 60);

    await checkRateLimit(KEY, T0);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        key: KEY,
        windowStart,
        count: 1,
        expiresAt: windowStart * 60 + 60,
      }),
    );
    expect(onConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        target: [rateLimits.key, rateLimits.windowStart],
        set: expect.objectContaining({ expiresAt: windowStart * 60 + 60 }),
      }),
    );
  });

  it("derives the expiry from the window length, not from a fixed minute scale", async () => {
    const { values } = installD1(5);
    const windowStart = Math.floor(T0 / 1000 / 86_400);

    const result = await checkRateLimitWindow(
      "ai-daily:org_001",
      { limit: 10, windowSeconds: 86_400 },
      T0,
    );

    expect(result.allowed).toBe(true);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "ai-daily:org_001",
        windowStart,
        expiresAt: windowStart * 86_400 + 86_400,
      }),
    );
  });

  it("keeps the short spacing window expiry comparable with long windows", async () => {
    const { values } = installD1(1);
    const windowStart = Math.floor(T0 / 1000 / 5);

    await checkRateLimitWindow("ai-interval:org_001", { limit: 1, windowSeconds: 5 }, T0);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        windowStart,
        expiresAt: windowStart * 5 + 5,
      }),
    );
  });
});
