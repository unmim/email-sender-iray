import { describe, it, expect, vi } from "vitest";
import {
  buildProviderQuotaWindows,
  describeQuotaDenial,
  getProviderQuotaUsage,
  providerQuotaDayIndex,
  providerQuotaMonthIndex,
  releaseProviderQuota,
  reserveProviderQuota,
} from "@/lib/provider-quota";
import type { D1Db } from "@/lib/db/d1-client";

const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);
const QUOTA_INPUT = {
  organizationId: "org_001",
  providerId: "ep_001",
  dailyLimit: 100,
  monthlyLimit: 2000,
};

interface FakeDb {
  db: D1Db;
  inserts: Record<string, unknown>[];
  counters: { updates: number; selects: number; next: number };
}

function createFakeDb(
  options: { counts?: number[]; rows?: { key: string; count: number }[] } = {},
): FakeDb {
  const counts = options.counts ?? [];
  const rows = options.rows ?? [];
  const counters = { updates: 0, selects: 0, next: 0 };
  const inserts: Record<string, unknown>[] = [];

  const db = {
    insert: vi.fn(() => ({
      values: (values: Record<string, unknown>) => {
        inserts.push(values);
        return {
          onConflictDoUpdate: () => ({
            returning: async () => [{ count: counts[counters.next++] ?? 1 }],
          }),
        };
      },
    })),
    update: vi.fn(() => ({
      set: () => ({
        where: async () => {
          counters.updates += 1;
        },
      }),
    })),
    select: vi.fn(() => ({
      from: () => ({
        where: async () => {
          counters.selects += 1;
          return rows;
        },
      }),
    })),
  } as unknown as D1Db;

  return { db, inserts, counters };
}

describe("providerQuotaDayIndex", () => {
  it("indexes whole UTC days", () => {
    const lateEvening = Date.UTC(2026, 10, 6, 23, 59, 59);
    const nextMidnight = Date.UTC(2026, 10, 7, 0, 0, 0);

    expect(providerQuotaDayIndex(nextMidnight)).toBe(providerQuotaDayIndex(lateEvening) + 1);
  });
});

describe("buildProviderQuotaWindows", () => {
  it("keys the day and month windows per connection", () => {
    const windows = buildProviderQuotaWindows({ ...QUOTA_INPUT, now: NOW });
    const dayIndex = providerQuotaDayIndex(NOW);

    expect(windows.day).toEqual({
      key: `provider-quota:org_001:ep_001:day:${dayIndex}`,
      windowStart: dayIndex,
      expiresAt: (dayIndex + 1) * 86_400,
      limit: 100,
      window: "day",
    });
    expect(windows.month).toEqual({
      key: `provider-quota:org_001:ep_001:month:${providerQuotaMonthIndex(NOW)}`,
      windowStart: providerQuotaMonthIndex(NOW),
      expiresAt: Date.UTC(2026, 11, 1) / 1000,
      limit: 2000,
      window: "month",
    });
  });

  it("rolls the day window over at UTC midnight", () => {
    const lateEvening = Date.UTC(2026, 10, 6, 23, 59, 59);
    const nextMidnight = Date.UTC(2026, 10, 7, 0, 0, 0);

    const before = buildProviderQuotaWindows({ ...QUOTA_INPUT, now: lateEvening });
    const after = buildProviderQuotaWindows({ ...QUOTA_INPUT, now: nextMidnight });

    expect(before.day?.expiresAt).toBe((after.day?.windowStart ?? 0) * 86_400);
    expect(after.day?.key).not.toBe(before.day?.key);
  });

  it("rolls the month window over at the UTC month boundary", () => {
    const lastDayOfMonth = Date.UTC(2026, 10, 30, 23, 59, 59);
    const firstDayOfNextMonth = Date.UTC(2026, 11, 1, 0, 0, 0);

    const before = buildProviderQuotaWindows({ ...QUOTA_INPUT, now: lastDayOfMonth });
    const after = buildProviderQuotaWindows({ ...QUOTA_INPUT, now: firstDayOfNextMonth });

    expect(before.month?.expiresAt).toBe(Date.UTC(2026, 11, 1) / 1000);
    expect(after.month?.windowStart).toBe((before.month?.windowStart ?? 0) + 1);
    expect(after.month?.key).not.toBe(before.month?.key);
  });

  it("omits windows for unlimited limits", () => {
    const windows = buildProviderQuotaWindows({
      organizationId: "org_001",
      providerId: "ep_001",
      dailyLimit: null,
      monthlyLimit: null,
      now: NOW,
    });

    expect(windows).toEqual({ day: null, month: null });
  });
});

describe("reserveProviderQuota", () => {
  const windows = buildProviderQuotaWindows({ ...QUOTA_INPUT, now: NOW });

  it("grants the reservation while the post-increment count stays within the limit", async () => {
    const fake = createFakeDb({ counts: [100, 2000] });

    const result = await reserveProviderQuota(fake.db, windows, NOW);

    expect(result).toEqual({ allowed: true, windows: [windows.day, windows.month] });
    expect(fake.inserts).toEqual([
      {
        key: windows.day?.key,
        windowStart: windows.day?.windowStart,
        count: 1,
        expiresAt: windows.day?.expiresAt,
        updatedAt: new Date(NOW).toISOString(),
      },
      {
        key: windows.month?.key,
        windowStart: windows.month?.windowStart,
        count: 1,
        expiresAt: windows.month?.expiresAt,
        updatedAt: new Date(NOW).toISOString(),
      },
    ]);
    expect(fake.counters.updates).toBe(0);
  });

  it("denies and compensates when the day limit would be exceeded", async () => {
    const fake = createFakeDb({ counts: [101] });

    const result = await reserveProviderQuota(fake.db, windows, NOW);

    expect(result).toEqual({
      allowed: false,
      window: "day",
      used: 100,
      limit: 100,
      resetsAt: new Date((windows.day?.expiresAt ?? 0) * 1000).toISOString(),
    });
    expect(fake.counters.updates).toBe(1);
  });

  it("releases the granted day unit when the month limit denies", async () => {
    const fake = createFakeDb({ counts: [1, 2001] });

    const result = await reserveProviderQuota(fake.db, windows, NOW);

    expect(result).toMatchObject({ allowed: false, window: "month", used: 2000, limit: 2000 });
    expect(fake.counters.updates).toBe(2);
  });

  it("does nothing when no window is configured", async () => {
    const fake = createFakeDb();

    const result = await reserveProviderQuota(fake.db, { day: null, month: null }, NOW);

    expect(result).toEqual({ allowed: true, windows: [] });
    expect(fake.inserts).toHaveLength(0);
    expect(fake.counters.updates).toBe(0);
  });
});

describe("releaseProviderQuota", () => {
  it("skips the database when there is nothing to release", async () => {
    const fake = createFakeDb();

    await releaseProviderQuota(fake.db, [], NOW);

    expect(fake.counters.updates).toBe(0);
  });

  it("releases every reserved window", async () => {
    const windows = buildProviderQuotaWindows({ ...QUOTA_INPUT, now: NOW });
    const fake = createFakeDb();

    await releaseProviderQuota(fake.db, [windows.day!, windows.month!], NOW);

    expect(fake.counters.updates).toBe(2);
  });
});

describe("getProviderQuotaUsage", () => {
  it("maps stored counters back to their connection and window", async () => {
    const dayIndex = providerQuotaDayIndex(NOW);
    const monthIndex = providerQuotaMonthIndex(NOW);
    const fake = createFakeDb({
      rows: [
        { key: `provider-quota:org_001:ep_a:day:${dayIndex}`, count: 7 },
        { key: `provider-quota:org_001:ep_a:month:${monthIndex}`, count: 40 },
        { key: `provider-quota:org_001:ep_b:day:${dayIndex}`, count: 2 },
        { key: `provider-quota:other_org:ep_a:day:${dayIndex}`, count: 99 },
      ],
    });

    const usage = await getProviderQuotaUsage(fake.db, "org_001", ["ep_a", "ep_b", "ep_c"], NOW);

    expect(usage).toEqual({
      ep_a: { dayUsed: 7, monthUsed: 40 },
      ep_b: { dayUsed: 2, monthUsed: 0 },
      ep_c: { dayUsed: 0, monthUsed: 0 },
    });
    expect(fake.counters.selects).toBe(1);
  });

  it("returns no usage and skips the query when there are no connections", async () => {
    const fake = createFakeDb();

    const usage = await getProviderQuotaUsage(fake.db, "org_001", [], NOW);

    expect(usage).toEqual({});
    expect(fake.counters.selects).toBe(0);
  });
});

describe("describeQuotaDenial", () => {
  it("explains a daily denial with the reset time", () => {
    expect(
      describeQuotaDenial("Resend Prod", {
        allowed: false,
        window: "day",
        used: 100,
        limit: 100,
        resetsAt: "2026-11-07T00:00:00.000Z",
      }),
    ).toBe(
      "Daily send limit of 100 emails reached for Resend Prod — resets at 2026-11-07T00:00:00.000Z",
    );
  });

  it("explains a monthly denial with the reset time", () => {
    expect(
      describeQuotaDenial("Brevo Main", {
        allowed: false,
        window: "month",
        used: 2000,
        limit: 2000,
        resetsAt: "2026-12-01T00:00:00.000Z",
      }),
    ).toBe(
      "Monthly send limit of 2000 emails reached for Brevo Main — resets at 2026-12-01T00:00:00.000Z",
    );
  });
});
