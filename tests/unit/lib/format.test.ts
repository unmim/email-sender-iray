import { describe, it, expect, vi, afterEach } from "vitest";
import {
  formatRelativeTime,
  formatFullDate,
  formatShortDateTime,
  formatTimeUntil,
  formatCostMicros,
} from "../../../src/lib/format";

const NOW = new Date("2026-09-30T12:00:00.000Z");

afterEach(() => {
  vi.useRealTimers();
});

describe("formatRelativeTime", () => {
  it("returns 'just now' for less than 45 seconds ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const iso = new Date(NOW.getTime() - 30_000).toISOString();
    expect(formatRelativeTime(iso)).toBe("just now");
  });

  it("returns minutes ago for less than an hour ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const iso = new Date(NOW.getTime() - 5 * 60_000).toISOString();
    expect(formatRelativeTime(iso)).toBe("5m ago");
  });

  it("returns hours ago for less than a day ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const iso = new Date(NOW.getTime() - 3 * 60 * 60_000).toISOString();
    expect(formatRelativeTime(iso)).toBe("3h ago");
  });

  it("returns days ago for less than a week ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const iso = new Date(NOW.getTime() - 2 * 24 * 60 * 60_000).toISOString();
    expect(formatRelativeTime(iso)).toBe("2d ago");
  });

  it("returns a locale date for a week or more ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const iso = new Date(NOW.getTime() - 10 * 24 * 60 * 60_000).toISOString();
    const result = formatRelativeTime(iso);
    expect(result).toBe(new Date(iso).toLocaleDateString());
    expect(result).not.toMatch(/ago$/);
  });

  it("returns the input unchanged for an invalid date", () => {
    expect(formatRelativeTime("not-a-date")).toBe("not-a-date");
  });
});

describe("formatFullDate", () => {
  it("formats a valid ISO date as a locale date-time string", () => {
    const iso = "2026-09-30T10:15:00.000Z";
    expect(formatFullDate(iso)).toBe(new Date(iso).toLocaleString());
  });

  it("returns the input unchanged for an invalid date", () => {
    expect(formatFullDate("not-a-date")).toBe("not-a-date");
  });
});

describe("formatShortDateTime", () => {
  it("formats a valid ISO date as a compact local date-time", () => {
    const iso = "2026-09-30T10:15:00.000Z";
    expect(formatShortDateTime(iso)).toBe(
      new Date(iso).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    );
  });

  it("omits the seconds from the rendered value", () => {
    const iso = "2026-09-30T10:15:42.000Z";
    expect(formatShortDateTime(iso)).not.toContain("42");
  });

  it("returns the input unchanged for an invalid date", () => {
    expect(formatShortDateTime("not-a-date")).toBe("not-a-date");
  });
});

describe("formatTimeUntil", () => {
  const NOW = new Date("2026-09-30T12:00:00.000Z").getTime();

  it("counts down in minutes below an hour", () => {
    expect(formatTimeUntil("2026-09-30T12:12:00.000Z", NOW)).toBe("in 12m");
  });

  it("rounds a partial minute up so a due time is never shown as elapsed", () => {
    expect(formatTimeUntil("2026-09-30T12:00:01.000Z", NOW)).toBe("in 1m");
  });

  it("counts down in hours below a day", () => {
    expect(formatTimeUntil("2026-09-30T15:00:00.000Z", NOW)).toBe("in 3h");
  });

  it("counts down in days from a day onwards", () => {
    expect(formatTimeUntil("2026-10-02T12:00:00.000Z", NOW)).toBe("in 2d");
  });

  it("reports an elapsed instant as due now", () => {
    expect(formatTimeUntil("2026-09-30T11:59:59.000Z", NOW)).toBe("due now");
  });

  it("reports the exact instant as due now", () => {
    expect(formatTimeUntil("2026-09-30T12:00:00.000Z", NOW)).toBe("due now");
  });

  it("returns the input unchanged for an invalid date", () => {
    expect(formatTimeUntil("not-a-date", NOW)).toBe("not-a-date");
  });
});

describe("formatCostMicros", () => {
  it("returns a dash for null and undefined", () => {
    expect(formatCostMicros(null)).toBe("—");
    expect(formatCostMicros(undefined)).toBe("—");
  });

  it("formats micros as dollars with 6 fraction digits by default", () => {
    expect(formatCostMicros("400")).toBe("$0.000400");
  });

  it("supports a custom fraction-digit precision", () => {
    expect(formatCostMicros("2500", 4)).toBe("$0.0025");
  });

  it("renders a zero estimate as unknown rather than as a free price", () => {
    expect(formatCostMicros("0")).toBe("Unknown");
  });

  it("widens the precision so a known estimate is never shown as zero", () => {
    expect(formatCostMicros("50", 4)).toBe("$0.00005");
  });

  it("returns a dash for a non-numeric value", () => {
    expect(formatCostMicros("abc")).toBe("—");
  });
});
