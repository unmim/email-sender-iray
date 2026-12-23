import { describe, it, expect } from "vitest";
import { normalizeOccurredAt } from "@/lib/webhooks/event-normalization";

describe("normalizeOccurredAt", () => {
  it("keeps an ISO-8601 timestamp", () => {
    expect(normalizeOccurredAt("2026-11-05T16:33:54.907Z")).toBe("2026-11-05T16:33:54.907Z");
  });

  it("converts Unix seconds to ISO-8601", () => {
    expect(normalizeOccurredAt(1770146431)).toBe("2026-02-03T19:20:31.000Z");
  });

  it("converts Unix seconds with a fraction to ISO-8601", () => {
    expect(normalizeOccurredAt(1770146431.658)).toBe("2026-02-03T19:20:31.658Z");
  });

  it("converts Unix milliseconds to ISO-8601", () => {
    expect(normalizeOccurredAt(1770146431658)).toBe("2026-02-03T19:20:31.658Z");
  });

  it("converts a numeric string as Unix seconds", () => {
    expect(normalizeOccurredAt("1770146431")).toBe("2026-02-03T19:20:31.000Z");
  });

  it("falls back when the value is missing", () => {
    expect(normalizeOccurredAt(undefined, "2026-01-01T00:00:00.000Z")).toBe(
      "2026-01-01T00:00:00.000Z",
    );
  });

  it("falls back when the value cannot be parsed", () => {
    expect(normalizeOccurredAt("not a date", "2026-01-01T00:00:00.000Z")).toBe(
      "2026-01-01T00:00:00.000Z",
    );
  });
});
