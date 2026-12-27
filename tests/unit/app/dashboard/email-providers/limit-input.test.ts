import { describe, it, expect } from "vitest";
import { formatLimitInput, parseLimitInput } from "@/app/dashboard/email-providers/limit-input";

describe("parseLimitInput", () => {
  it("maps an empty field to unlimited", () => {
    expect(parseLimitInput("")).toEqual({ ok: true, value: null });
    expect(parseLimitInput("   ")).toEqual({ ok: true, value: null });
  });

  it("treats a missing field like an empty one instead of throwing", () => {
    expect(parseLimitInput(undefined)).toEqual({ ok: true, value: null });
    expect(parseLimitInput(null)).toEqual({ ok: true, value: null });
  });

  it("parses whole numbers, including zero", () => {
    expect(parseLimitInput("500")).toEqual({ ok: true, value: 500 });
    expect(parseLimitInput("0")).toEqual({ ok: true, value: 0 });
    expect(parseLimitInput(" 42 ")).toEqual({ ok: true, value: 42 });
  });

  it("rejects negative, fractional, and formatted input", () => {
    expect(parseLimitInput("-1").ok).toBe(false);
    expect(parseLimitInput("1.5").ok).toBe(false);
    expect(parseLimitInput("1,000").ok).toBe(false);
    expect(parseLimitInput("1e3").ok).toBe(false);
    expect(parseLimitInput("ten").ok).toBe(false);
  });

  it("rejects values outside the safe integer range", () => {
    expect(parseLimitInput("9007199254740993").ok).toBe(false);
  });
});

describe("formatLimitInput", () => {
  it("renders unlimited as an empty field", () => {
    expect(formatLimitInput(null)).toBe("");
  });

  it("renders a stored limit as an editable number", () => {
    expect(formatLimitInput(0)).toBe("0");
    expect(formatLimitInput(1500)).toBe("1500");
  });
});
