import { describe, it, expect } from "vitest";
import {
  EMAIL_EVENT_TYPES,
  OUTBOUND_EVENT_TYPES,
  PROVIDER_DOWN_EVENT_TYPE,
  findUnknownEventTypes,
  isKnownEventType,
} from "@/lib/webhooks/event-types";

describe("isKnownEventType", () => {
  it("accepts email events and provider.down", () => {
    for (const type of EMAIL_EVENT_TYPES) {
      expect(isKnownEventType(type)).toBe(true);
    }
    expect(isKnownEventType(PROVIDER_DOWN_EVENT_TYPE)).toBe(true);
  });

  it("rejects unknown types", () => {
    expect(isKnownEventType("deliverd")).toBe(false);
    expect(isKnownEventType("")).toBe(false);
    expect(isKnownEventType("PROVIDER.DOWN")).toBe(false);
  });
});

describe("findUnknownEventTypes", () => {
  it("returns an empty list for known types", () => {
    expect(findUnknownEventTypes(["delivered", "provider.down"])).toEqual([]);
    expect(findUnknownEventTypes([])).toEqual([]);
  });

  it("returns only the unknown entries", () => {
    expect(findUnknownEventTypes(["delivered", "deliverd", "bounced ", ""])).toEqual([
      "deliverd",
      "bounced ",
      "",
    ]);
  });

  it("covers every outbound type", () => {
    expect(findUnknownEventTypes([...OUTBOUND_EVENT_TYPES])).toEqual([]);
  });
});
