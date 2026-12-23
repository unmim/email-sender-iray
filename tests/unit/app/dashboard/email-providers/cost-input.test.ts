import { describe, it, expect } from "vitest";
import { formatCostInput, parseCostInput } from "@/app/dashboard/email-providers/cost-input";

describe("parseCostInput", () => {
  it("maps a blank field to the provider list price", () => {
    expect(parseCostInput("")).toEqual({ ok: true, value: null });
    expect(parseCostInput("   ")).toEqual({ ok: true, value: null });
    expect(parseCostInput(null)).toEqual({ ok: true, value: null });
    expect(parseCostInput(undefined)).toEqual({ ok: true, value: null });
  });

  it("maps a zero amount to the provider list price", () => {
    expect(parseCostInput("0")).toEqual({ ok: true, value: null });
    expect(parseCostInput("0.00")).toEqual({ ok: true, value: null });
  });

  it("converts a USD amount to exact micro-USD", () => {
    expect(parseCostInput("0.000400")).toEqual({ ok: true, value: "400" });
    expect(parseCostInput("0.5")).toEqual({ ok: true, value: "500000" });
    expect(parseCostInput("1")).toEqual({ ok: true, value: "1000000" });
  });

  it("rejects a malformed or over-precise amount with an actionable message", () => {
    const result = parseCostInput("0.0000001");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("up to 6 decimals");
    }
    expect(parseCostInput("abc").ok).toBe(false);
    expect(parseCostInput("-1").ok).toBe(false);
  });
});

describe("formatCostInput", () => {
  it("renders a stored override as the USD form", () => {
    expect(formatCostInput("400")).toBe("0.000400");
    expect(formatCostInput("1500000")).toBe("1.500000");
  });

  it("renders a missing override as a blank field", () => {
    expect(formatCostInput(null)).toBe("");
    expect(formatCostInput(undefined)).toBe("");
  });
});
