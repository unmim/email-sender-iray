import { describe, it, expect } from "vitest";
import { localDateTimeToInstant } from "@/app/dashboard/email-messages/compose/schedule-time";

describe("localDateTimeToInstant", () => {
  it("resolves a datetime-local value to the instant the browser denotes", () => {
    const instant = localDateTimeToInstant("2026-11-05T14:30");

    expect(instant).not.toBeNull();
    const parsed = new Date(instant as string);
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(10);
    expect(parsed.getDate()).toBe(5);
    expect(parsed.getHours()).toBe(14);
    expect(parsed.getMinutes()).toBe(30);
  });

  it("keeps the same wall clock when the value carries seconds", () => {
    const instant = localDateTimeToInstant("2026-11-05T14:30:45");

    expect(instant).not.toBeNull();
    const parsed = new Date(instant as string);
    expect(parsed.getHours()).toBe(14);
    expect(parsed.getMinutes()).toBe(30);
    expect(parsed.getSeconds()).toBe(45);
  });

  it("returns a UTC ISO string", () => {
    const instant = localDateTimeToInstant("2026-11-05T14:30");

    expect(instant).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("rejects a value that is not a local date-time", () => {
    expect(localDateTimeToInstant("2026-11-05")).toBeNull();
    expect(localDateTimeToInstant("14:30")).toBeNull();
    expect(localDateTimeToInstant("not-a-date")).toBeNull();
    expect(localDateTimeToInstant("")).toBeNull();
  });

  it("rejects an impossible local date-time", () => {
    expect(localDateTimeToInstant("2026-02-30T10:00")).toBeNull();
  });
});
