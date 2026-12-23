import { describe, it, expect } from "vitest";
import {
  estimatedCostUsdOrNull,
  formatEstimatedCost,
  isKnownCostMicros,
  microsToUsd,
  resolveEstimatedCostMicros,
  usdToMicros,
  validateCostOverrideMicros,
} from "@/lib/provider-cost";

describe("isKnownCostMicros", () => {
  it("accepts a positive whole number of micro-USD", () => {
    expect(isKnownCostMicros("400")).toBe(true);
  });

  it("rejects zero, missing, and malformed values", () => {
    expect(isKnownCostMicros("0")).toBe(false);
    expect(isKnownCostMicros(null)).toBe(false);
    expect(isKnownCostMicros(undefined)).toBe(false);
    expect(isKnownCostMicros("")).toBe(false);
    expect(isKnownCostMicros("12.5")).toBe(false);
    expect(isKnownCostMicros("-400")).toBe(false);
    expect(isKnownCostMicros("400usd")).toBe(false);
  });
});

describe("resolveEstimatedCostMicros", () => {
  it("prefers the connection override over the catalog price and the adapter estimate", () => {
    expect(
      resolveEstimatedCostMicros({
        overrideMicros: "700",
        catalogMicros: "400",
        adapterMicros: "250",
      }),
    ).toBe("700");
  });

  it("uses the catalog list price when there is no override", () => {
    expect(resolveEstimatedCostMicros({ catalogMicros: "400", adapterMicros: "250" })).toBe("400");
  });

  it("falls back to the adapter estimate when no list price is known", () => {
    expect(resolveEstimatedCostMicros({ adapterMicros: "250" })).toBe("250");
  });

  it("skips an unknown or malformed source and consults the next one", () => {
    expect(
      resolveEstimatedCostMicros({
        overrideMicros: "0",
        catalogMicros: "not-a-number",
        adapterMicros: "250",
      }),
    ).toBe("250");
  });

  it("reports an unknown cost when no source knows a price", () => {
    expect(resolveEstimatedCostMicros({})).toBe("0");
    expect(
      resolveEstimatedCostMicros({
        overrideMicros: null,
        catalogMicros: null,
        adapterMicros: null,
      }),
    ).toBe("0");
  });
});

describe("validateCostOverrideMicros", () => {
  it("maps a missing value to the catalog list price", () => {
    expect(validateCostOverrideMicros(undefined)).toEqual({ ok: true, value: null });
    expect(validateCostOverrideMicros(null)).toEqual({ ok: true, value: null });
    expect(validateCostOverrideMicros("")).toEqual({ ok: true, value: null });
  });

  it("maps a zero override to the catalog list price", () => {
    expect(validateCostOverrideMicros("0")).toEqual({ ok: true, value: null });
  });

  it("keeps a positive whole number of micro-USD", () => {
    expect(validateCostOverrideMicros("700")).toEqual({ ok: true, value: "700" });
  });

  it("rejects a negative, fractional, or non-numeric override", () => {
    expect(validateCostOverrideMicros("-700").ok).toBe(false);
    expect(validateCostOverrideMicros("70.5").ok).toBe(false);
    expect(validateCostOverrideMicros("7e2").ok).toBe(false);
    expect(validateCostOverrideMicros("abc").ok).toBe(false);
  });
});

describe("microsToUsd", () => {
  it("converts micro-USD to a six-decimal USD string", () => {
    expect(microsToUsd("400")).toBe("0.000400");
    expect(microsToUsd("1000000")).toBe("1.000000");
    expect(microsToUsd("1500000")).toBe("1.500000");
  });

  it("converts a zero amount without losing precision", () => {
    expect(microsToUsd("0")).toBe("0.000000");
  });

  it("returns a zero amount for a malformed value", () => {
    expect(microsToUsd("abc")).toBe("0.000000");
  });
});

describe("usdToMicros", () => {
  it("converts a USD amount to micro-USD without floating point", () => {
    expect(usdToMicros("0.000400")).toBe("400");
    expect(usdToMicros("0.5")).toBe("500000");
    expect(usdToMicros("1")).toBe("1000000");
    expect(usdToMicros("0.000001")).toBe("1");
  });

  it("rejects an empty, malformed, negative, or over-precise amount", () => {
    expect(usdToMicros("")).toBeNull();
    expect(usdToMicros("abc")).toBeNull();
    expect(usdToMicros("-1")).toBeNull();
    expect(usdToMicros("1e3")).toBeNull();
    expect(usdToMicros("0.0000001")).toBeNull();
    expect(usdToMicros("1.2.3")).toBeNull();
  });
});

describe("estimatedCostUsdOrNull", () => {
  it("returns null when no estimate is known", () => {
    expect(estimatedCostUsdOrNull(null)).toBeNull();
    expect(estimatedCostUsdOrNull(undefined)).toBeNull();
    expect(estimatedCostUsdOrNull("0")).toBeNull();
  });

  it("returns the exact USD estimate when one is known", () => {
    expect(estimatedCostUsdOrNull("400")).toBe("0.000400");
  });
});

describe("formatEstimatedCost", () => {
  it("renders an unknown price as Unknown, never as a free price", () => {
    expect(formatEstimatedCost("0")).toBe("Unknown");
  });

  it("renders a missing or malformed value as a dash", () => {
    expect(formatEstimatedCost(null)).toBe("—");
    expect(formatEstimatedCost(undefined)).toBe("—");
    expect(formatEstimatedCost("abc")).toBe("—");
  });

  it("formats micro-USD as dollars with six fraction digits by default", () => {
    expect(formatEstimatedCost("400")).toBe("$0.000400");
    expect(formatEstimatedCost("1500000")).toBe("$1.500000");
  });

  it("truncates to a custom precision without exceeding the estimate", () => {
    expect(formatEstimatedCost("2500", 4)).toBe("$0.0025");
    expect(formatEstimatedCost("1999", 4)).toBe("$0.0019");
  });

  it("widens the precision so a known estimate is never shown as zero", () => {
    expect(formatEstimatedCost("50", 4)).toBe("$0.00005");
    expect(formatEstimatedCost("1", 4)).toBe("$0.000001");
  });
});
