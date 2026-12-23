import { describe, it, expect } from "vitest";
import { parseScheduledInstant } from "@/lib/scheduled-at";

describe("parseScheduledInstant", () => {
  it("canonicalizes a UTC instant", () => {
    expect(parseScheduledInstant("2026-11-05T14:30:00.000Z")).toBe("2026-11-05T14:30:00.000Z");
  });

  it("canonicalizes an instant with a positive offset to UTC", () => {
    expect(parseScheduledInstant("2026-11-05T14:30:00+02:00")).toBe("2026-11-05T12:30:00.000Z");
  });

  it("canonicalizes an instant with a negative offset to UTC", () => {
    expect(parseScheduledInstant("2026-11-05T14:30:00-05:00")).toBe("2026-11-05T19:30:00.000Z");
  });

  it("accepts a lower-case z designator", () => {
    expect(parseScheduledInstant("2026-11-05t14:30:00z")).toBe("2026-11-05T14:30:00.000Z");
  });

  it("rejects a local date-time without an offset", () => {
    expect(parseScheduledInstant("2026-11-05T14:30")).toBeNull();
  });

  it("rejects a date without a time or offset", () => {
    expect(parseScheduledInstant("2026-11-05")).toBeNull();
  });

  it("rejects an offset without a colon", () => {
    expect(parseScheduledInstant("2026-11-05T14:30:00+0200")).toBeNull();
  });

  it("rejects a value that is not a date at all", () => {
    expect(parseScheduledInstant("not-a-date")).toBeNull();
  });

  it("rejects an out-of-range date", () => {
    expect(parseScheduledInstant("2026-13-45T99:99:00Z")).toBeNull();
  });

  it("rejects an empty value", () => {
    expect(parseScheduledInstant("   ")).toBeNull();
  });

  it("trims surrounding whitespace before canonicalizing", () => {
    expect(parseScheduledInstant("  2026-11-05T14:30:00+02:00  ")).toBe("2026-11-05T12:30:00.000Z");
  });

  it("accepts explicit zero offsets", () => {
    expect(parseScheduledInstant("2026-11-05T14:30:00+00:00")).toBe("2026-11-05T14:30:00.000Z");
    expect(parseScheduledInstant("2026-11-05T14:30:00-00:00")).toBe("2026-11-05T14:30:00.000Z");
  });

  it("rejects trailing text after the designator or offset", () => {
    expect(parseScheduledInstant("2026-11-05T14:30:00Zjunk")).toBeNull();
    expect(parseScheduledInstant("2026-11-05T14:30:00+02:00junk")).toBeNull();
  });

  it("rejects an offset with a single-digit hour", () => {
    expect(parseScheduledInstant("2026-11-05T14:30:00+2:00")).toBeNull();
  });
});
