import { describe, it, expect } from "vitest";
import {
  isNewerPaddleEvent,
  paddleEventOrderFromRow,
  parsePaddleOccurredAt,
} from "@/lib/paddle/event-order";

describe("parsePaddleOccurredAt", () => {
  it("parses an RFC 3339 timestamp into epoch milliseconds", () => {
    expect(parsePaddleOccurredAt("2026-11-24T12:00:00.000Z")).toBe(
      Date.parse("2026-11-24T12:00:00.000Z"),
    );
  });

  it("parses a timestamp with an offset", () => {
    expect(parsePaddleOccurredAt("2026-11-24T14:00:00+02:00")).toBe(
      Date.parse("2026-11-24T12:00:00.000Z"),
    );
  });

  it("accepts the microsecond precision Paddle sends", () => {
    expect(parsePaddleOccurredAt("2026-11-24T12:00:00.123456Z")).toBe(
      Date.parse("2026-11-24T12:00:00.123Z"),
    );
  });

  it("returns null for a missing timestamp", () => {
    expect(parsePaddleOccurredAt(undefined)).toBeNull();
    expect(parsePaddleOccurredAt(null)).toBeNull();
    expect(parsePaddleOccurredAt("")).toBeNull();
  });

  it("returns null for a value that is not a timestamp", () => {
    expect(parsePaddleOccurredAt("not-a-date")).toBeNull();
  });
});

describe("isNewerPaddleEvent", () => {
  const stored = { epochMs: 1_000, eventId: "evt_b" };

  it("applies an event when the row has no watermark", () => {
    expect(isNewerPaddleEvent(null, { epochMs: 1, eventId: "evt_a" })).toBe(true);
  });

  it("applies an event that happened later", () => {
    expect(isNewerPaddleEvent(stored, { epochMs: 1_001, eventId: "evt_a" })).toBe(true);
  });

  it("rejects an event that happened earlier", () => {
    expect(isNewerPaddleEvent(stored, { epochMs: 999, eventId: "evt_z" })).toBe(false);
  });

  it("breaks a timestamp tie with the greater event id", () => {
    expect(isNewerPaddleEvent(stored, { epochMs: 1_000, eventId: "evt_c" })).toBe(true);
    expect(isNewerPaddleEvent(stored, { epochMs: 1_000, eventId: "evt_a" })).toBe(false);
  });

  it("rejects the same event delivered twice", () => {
    expect(isNewerPaddleEvent(stored, { epochMs: 1_000, eventId: "evt_b" })).toBe(false);
  });

  it("does not compare the raw ISO strings", () => {
    // "2026-11-24T12:00:00.100Z" sorts before "2026-11-24T12:00:00.090Z"
    // lexicographically, but it happened later.
    const earlier = { epochMs: Date.parse("2026-11-24T12:00:00.090Z"), eventId: "evt_a" };
    const later = { epochMs: Date.parse("2026-11-24T12:00:00.100Z"), eventId: "evt_a" };
    expect(isNewerPaddleEvent(earlier, later)).toBe(true);
  });
});

describe("paddleEventOrderFromRow", () => {
  it("reads the watermark of a row", () => {
    expect(paddleEventOrderFromRow({ paddleEventEpochMs: 1_000, paddleEventId: "evt_a" })).toEqual({
      epochMs: 1_000,
      eventId: "evt_a",
    });
  });

  it("treats a row without a watermark as unordered", () => {
    expect(paddleEventOrderFromRow({ paddleEventEpochMs: null, paddleEventId: null })).toBeNull();
    expect(paddleEventOrderFromRow({ paddleEventEpochMs: 1_000, paddleEventId: null })).toBeNull();
  });
});
