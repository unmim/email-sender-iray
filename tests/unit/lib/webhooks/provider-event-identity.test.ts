import { describe, it, expect } from "vitest";
import {
  buildProviderEventDedupeKey,
  normalizeRecipient,
} from "@/lib/webhooks/provider-event-identity";

describe("normalizeRecipient", () => {
  it("trims and lower-cases the address", () => {
    expect(normalizeRecipient("  Alice@Example.COM ")).toBe("alice@example.com");
  });

  it("returns an empty string for a missing recipient", () => {
    expect(normalizeRecipient(undefined)).toBe("");
    expect(normalizeRecipient(null)).toBe("");
    expect(normalizeRecipient("   ")).toBe("");
  });
});

describe("buildProviderEventDedupeKey", () => {
  const base = {
    attemptKey: "attempt_001",
    eventType: "delivered",
    recipient: "alice@example.com",
    occurredAt: "2026-11-24T12:00:00.000Z",
  };

  it("gives the same key to the same event", () => {
    expect(buildProviderEventDedupeKey(base)).toBe(buildProviderEventDedupeKey({ ...base }));
  });

  it("separates two recipients of the same message and timestamp", () => {
    const first = buildProviderEventDedupeKey(base);
    const second = buildProviderEventDedupeKey({ ...base, recipient: "bob@example.com" });

    expect(first).not.toBe(second);
  });

  it("treats a differently cased recipient as the same recipient", () => {
    expect(buildProviderEventDedupeKey(base)).toBe(
      buildProviderEventDedupeKey({ ...base, recipient: "Alice@Example.com" }),
    );
  });

  it("separates two event types of the same attempt", () => {
    expect(buildProviderEventDedupeKey(base)).not.toBe(
      buildProviderEventDedupeKey({ ...base, eventType: "opened" }),
    );
  });

  it("separates two attempts of the same message", () => {
    expect(buildProviderEventDedupeKey(base)).not.toBe(
      buildProviderEventDedupeKey({ ...base, attemptKey: "attempt_002" }),
    );
  });

  it("uses the provider event id instead of the timestamp when the provider has one", () => {
    const first = buildProviderEventDedupeKey({
      ...base,
      providerEventId: "evt_001",
      occurredAt: "2026-11-24T12:00:00.000Z",
    });
    const replay = buildProviderEventDedupeKey({
      ...base,
      providerEventId: "evt_001",
      occurredAt: "2026-11-24T12:00:01.000Z",
    });

    expect(first).toBe(replay);
  });

  it("separates two provider events with different ids", () => {
    expect(buildProviderEventDedupeKey({ ...base, providerEventId: "evt_001" })).not.toBe(
      buildProviderEventDedupeKey({ ...base, providerEventId: "evt_002" }),
    );
  });

  it("falls back to the timestamp when the provider has no event id", () => {
    const first = buildProviderEventDedupeKey(base);
    const later = buildProviderEventDedupeKey({ ...base, occurredAt: "2026-11-24T12:00:01.000Z" });

    expect(first).not.toBe(later);
  });

  it("never collides with a legacy key", () => {
    expect(buildProviderEventDedupeKey(base).startsWith("legacy:")).toBe(false);
  });
});
