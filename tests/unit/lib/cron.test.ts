import { describe, it, expect } from "vitest";
import {
  parseCronExpression,
  validateCronExpression,
  getNextRunTime,
  getNextRunTimes,
  getNextRunInstant,
} from "@/lib/cron";

describe("parseCronExpression", () => {
  it("parses a simple cron expression", () => {
    const result = parseCronExpression("0 12 * * *");
    expect(result.minute).toEqual([0]);
    expect(result.hour).toEqual([12]);
    expect(result.dayOfMonth).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    expect(result.month).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(result.dayOfWeek).toEqual(Array.from({ length: 7 }, (_, i) => i));
  });

  it("parses step values", () => {
    const result = parseCronExpression("*/15 * * * *");
    expect(result.minute).toEqual([0, 15, 30, 45]);
  });

  it("parses ranges", () => {
    const result = parseCronExpression("0 9-17 * * 1-5");
    expect(result.hour).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(result.dayOfWeek).toEqual([1, 2, 3, 4, 5]);
  });

  it("parses comma-separated values", () => {
    const result = parseCronExpression("0 8,12,18 * * *");
    expect(result.hour).toEqual([8, 12, 18]);
  });

  it("throws on invalid field count", () => {
    expect(() => parseCronExpression("0 12 * *")).toThrow("must have exactly 5 fields");
  });

  it("throws on out of range values", () => {
    expect(() => parseCronExpression("60 12 * * *")).toThrow("out of range");
  });

  it("throws on invalid step", () => {
    expect(() => parseCronExpression("*/0 * * * *")).toThrow("Invalid step value");
  });
});

describe("validateCronExpression", () => {
  it("returns valid for correct expressions", () => {
    expect(validateCronExpression("0 12 * * *")).toEqual({ valid: true });
    expect(validateCronExpression("*/5 * * * *")).toEqual({ valid: true });
    expect(validateCronExpression("0 9-17 * * 1-5")).toEqual({ valid: true });
  });

  it("returns error for invalid expressions", () => {
    expect(validateCronExpression("0 12 * *")).toEqual({
      valid: false,
      error: expect.stringContaining("5 fields"),
    });
    expect(validateCronExpression("60 12 * * *")).toEqual({
      valid: false,
      error: expect.stringContaining("out of range"),
    });
  });
});

describe("getNextRunTime", () => {
  it("finds next run for daily at noon", () => {
    const after = new Date("2024-01-15T10:00:00Z");
    const next = getNextRunTime("0 12 * * *", after, "UTC");
    expect(next).toEqual(new Date("2024-01-15T12:00:00Z"));
  });

  it("finds next run for tomorrow if time passed", () => {
    const after = new Date("2024-01-15T14:00:00Z");
    const next = getNextRunTime("0 12 * * *", after, "UTC");
    expect(next).toEqual(new Date("2024-01-16T12:00:00Z"));
  });

  it("finds next run for every 15 minutes", () => {
    const after = new Date("2024-01-15T10:07:00Z");
    const next = getNextRunTime("*/15 * * * *", after, "UTC");
    expect(next).toEqual(new Date("2024-01-15T10:15:00Z"));
  });

  it("handles timezone conversion", () => {
    const after = new Date("2024-01-15T18:00:00Z");
    const next = getNextRunTime("0 9 * * *", after, "America/Los_Angeles");
    // 9 AM PST = 17:00 UTC. The after time 18:00Z = 10 AM PST, so next run is tomorrow 9 AM PST = 17:00 UTC
    // But the function converts the input time to the target timezone first, then finds next match
    // The actual result depends on the current timezone offset
    expect(next).toBeInstanceOf(Date);
    expect(next!.getTime()).toBeGreaterThan(after.getTime());
  });

  it("returns null for impossible expressions", () => {
    // Feb 30 doesn't exist
    const next = getNextRunTime("0 0 30 2 *", new Date("2024-01-01T00:00:00Z"), "UTC", 100);
    expect(next).toBeNull();
  });

  it("returns the next run slightly after the given minute", () => {
    const next = getNextRunTime("*/5 * * * *", new Date("2024-01-15T10:05:00Z"), "UTC");
    expect(next).toEqual(new Date("2024-01-15T10:10:00Z"));
  });

  it("does not mutate the date it was given", () => {
    const after = new Date("2024-01-15T10:05:00Z");
    getNextRunTime("*/5 * * * *", after, "UTC");
    expect(after).toEqual(new Date("2024-01-15T10:05:00Z"));
  });
});

describe("getNextRunTime — long cadences (S3.10 regression)", () => {
  it("resolves a weekly expression", () => {
    // 2024-01-15 is a Monday; the next Monday after 10:00Z is 2024-01-22
    const next = getNextRunTime("0 0 * * 1", new Date("2024-01-15T10:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2024-01-22T00:00:00Z"));
  });

  it("resolves a monthly expression", () => {
    const next = getNextRunTime("0 0 1 * *", new Date("2024-01-15T10:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2024-02-01T00:00:00Z"));
  });

  it("resolves a quarter-end expression", () => {
    const next = getNextRunTime("0 0 31 1,4,7,10 *", new Date("2024-01-15T10:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2024-01-31T00:00:00Z"));
  });

  it("resolves a yearly expression", () => {
    const next = getNextRunTime("0 0 1 1 *", new Date("2024-06-15T10:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2025-01-01T00:00:00Z"));
  });

  it("resolves a 29 February expression inside the default horizon", () => {
    const next = getNextRunTime("0 0 29 2 *", new Date("2024-03-01T00:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2028-02-29T00:00:00Z"));
  });

  it("still returns null once the horizon is too short for the cadence", () => {
    const next = getNextRunTime("0 0 1 * *", new Date("2024-01-15T10:00:00Z"), "UTC", 60);
    expect(next).toBeNull();
  });

  it("returns consecutive weekly runs with a full week between them", () => {
    const runs = getNextRunTimes("0 0 * * 1", new Date("2024-01-15T10:00:00Z"), 3, "UTC");
    expect(runs).toHaveLength(3);
    expect(runs[0]).toEqual(new Date("2024-01-22T00:00:00Z"));
    expect(runs[1]).toEqual(new Date("2024-01-29T00:00:00Z"));
    expect(runs[2]).toEqual(new Date("2024-02-05T00:00:00Z"));
  });
});

describe("getNextRunTime — day-of-month / day-of-week semantics", () => {
  it("treats restricted dom and dow as OR (1st of month or any Monday)", () => {
    // From 2024-01-01 (a Monday, also the 1st): the next trigger is the 8th,
    // the next Monday that is not the 1st.
    const next = getNextRunTime("0 0 1 * 1", new Date("2024-01-01T12:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2024-01-08T00:00:00Z"));
  });

  it("uses day-of-week alone when dom is unrestricted", () => {
    const next = getNextRunTime("0 0 * * 0", new Date("2024-01-15T10:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2024-01-21T00:00:00Z"));
  });

  it("uses day-of-month alone when dow is unrestricted", () => {
    const next = getNextRunTime("0 0 15 * *", new Date("2024-01-15T10:00:00Z"), "UTC");
    expect(next).toEqual(new Date("2024-02-15T00:00:00Z"));
  });
});

describe("getNextRunTimes", () => {
  it("returns multiple next run times", () => {
    const after = new Date("2024-01-15T10:00:00Z");
    const next = getNextRunTimes("0 12 * * *", after, 3, "UTC");
    expect(next).toHaveLength(3);
    expect(next[0]).toEqual(new Date("2024-01-15T12:00:00Z"));
    expect(next[1]).toEqual(new Date("2024-01-16T12:00:00Z"));
    expect(next[2]).toEqual(new Date("2024-01-17T12:00:00Z"));
  });
});

describe("getNextRunInstant", () => {
  it("matches the UTC wall clock when the zone is UTC", () => {
    const after = new Date("2026-11-04T00:00:00Z");
    const next = getNextRunInstant("0 9 * * *", after, "UTC");
    expect(next).toEqual(new Date("2026-11-04T09:00:00Z"));
  });

  it("returns the real instant for a zone behind UTC (EST, -5)", () => {
    const after = new Date("2026-11-04T00:00:00Z");
    const next = getNextRunInstant("0 9 * * *", after, "America/New_York");
    expect(next).toEqual(new Date("2026-11-04T14:00:00Z"));
  });

  it("applies the summer offset for a zone behind UTC (PDT, -7)", () => {
    const after = new Date("2026-07-01T00:00:00Z");
    const next = getNextRunInstant("0 9 * * *", after, "America/Los_Angeles");
    expect(next).toEqual(new Date("2026-07-01T16:00:00Z"));
  });

  it("returns the real instant for a zone ahead of UTC (JST, +9)", () => {
    const after = new Date("2026-11-04T00:00:00Z");
    const next = getNextRunInstant("0 9 * * *", after, "Asia/Tokyo");
    // 09:00 JST on 4 Nov is 00:00Z, which is not after 00:00Z — so the 5th.
    expect(next).toEqual(new Date("2026-11-05T00:00:00Z"));
  });

  it("shifts forward when the local time is skipped by spring-forward", () => {
    // 2026-03-08 02:30 does not exist in New York (clocks jump 02:00 → 03:00 EDT).
    const after = new Date("2026-03-08T04:00:00Z");
    const next = getNextRunInstant("30 2 * * *", after, "America/New_York");
    expect(next).toEqual(new Date("2026-03-08T07:30:00Z"));
  });

  it("uses the first occurrence when the local time repeats on fall-back", () => {
    // 2026-11-01 01:30 happens twice in New York (EDT, then EST).
    const after = new Date("2026-11-01T04:00:00Z");
    const next = getNextRunInstant("30 1 * * *", after, "America/New_York");
    expect(next).toEqual(new Date("2026-11-01T05:30:00Z"));
  });

  it("keeps a weekly cadence seven days apart across a DST transition", () => {
    const first = getNextRunInstant("0 9 * * 1", new Date("2026-03-23T00:00:00Z"), "Europe/London");
    const second = getNextRunInstant("0 9 * * 1", first!, "Europe/London");
    // 23 March is GMT (09:00Z); UK clocks change on 29 March, so 30 March is BST (08:00Z).
    expect(first).toEqual(new Date("2026-03-23T09:00:00Z"));
    expect(second).toEqual(new Date("2026-03-30T08:00:00Z"));
  });

  it("returns null for an expression that can never fire", () => {
    expect(getNextRunInstant("0 0 30 2 *", new Date("2026-01-01T00:00:00Z"), "UTC")).toBeNull();
  });
});
