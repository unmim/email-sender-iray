import { describe, it, expect } from "vitest";
import { validateProviderLimits } from "@/lib/provider-limits";

describe("validateProviderLimits", () => {
  it("treats omitted and null limits as unlimited", () => {
    expect(validateProviderLimits({})).toEqual({ ok: true, dailyLimit: null, monthlyLimit: null });
    expect(validateProviderLimits({ dailyLimit: null, monthlyLimit: null })).toEqual({
      ok: true,
      dailyLimit: null,
      monthlyLimit: null,
    });
  });

  it("keeps zero as a real, blocking limit", () => {
    expect(validateProviderLimits({ dailyLimit: 0, monthlyLimit: 0 })).toEqual({
      ok: true,
      dailyLimit: 0,
      monthlyLimit: 0,
    });
  });

  it("accepts a daily limit within the monthly limit", () => {
    expect(validateProviderLimits({ dailyLimit: 500, monthlyLimit: 2000 })).toEqual({
      ok: true,
      dailyLimit: 500,
      monthlyLimit: 2000,
    });
    expect(validateProviderLimits({ dailyLimit: 500, monthlyLimit: 500 })).toEqual({
      ok: true,
      dailyLimit: 500,
      monthlyLimit: 500,
    });
  });

  it("accepts a single-sided limit", () => {
    expect(validateProviderLimits({ dailyLimit: 500 })).toEqual({
      ok: true,
      dailyLimit: 500,
      monthlyLimit: null,
    });
    expect(validateProviderLimits({ monthlyLimit: 2000 })).toEqual({
      ok: true,
      dailyLimit: null,
      monthlyLimit: 2000,
    });
  });

  it("rejects a daily limit above the monthly limit", () => {
    expect(validateProviderLimits({ dailyLimit: 2001, monthlyLimit: 2000 })).toEqual({
      ok: false,
      message: "dailyLimit cannot exceed monthlyLimit",
    });
  });

  it("rejects negative limits", () => {
    expect(validateProviderLimits({ dailyLimit: -1 })).toEqual({
      ok: false,
      message: "dailyLimit must be a non-negative whole number of emails",
    });
    expect(validateProviderLimits({ monthlyLimit: -5 })).toEqual({
      ok: false,
      message: "monthlyLimit must be a non-negative whole number of emails",
    });
  });

  it("rejects fractional and out-of-range limits", () => {
    expect(validateProviderLimits({ dailyLimit: 1.5 }).ok).toBe(false);
    expect(validateProviderLimits({ monthlyLimit: Number.MAX_SAFE_INTEGER + 2 }).ok).toBe(false);
    expect(validateProviderLimits({ dailyLimit: Number.POSITIVE_INFINITY }).ok).toBe(false);
    expect(validateProviderLimits({ monthlyLimit: Number.NaN }).ok).toBe(false);
  });
});
