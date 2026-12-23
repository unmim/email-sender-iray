import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimitWindow: vi.fn() }));
vi.mock("@/lib/plan-limits", () => ({ getOrgPlanLimits: vi.fn() }));

import { getOrgPlanLimits } from "@/lib/plan-limits";
import { checkRateLimitWindow } from "@/lib/rate-limit";
import {
  consumeBuiltinGlobalAllowance,
  consumeBuiltinImageAllowance,
  enforceAiQuota,
  AiQuotaError,
} from "@/lib/ai/quota";

const mockedGetOrgPlanLimits = vi.mocked(getOrgPlanLimits);
const mockedCheckRateLimitWindow = vi.mocked(checkRateLimitWindow);

const MINUTE_KEY = "ai-interval:org_001";
const DAILY_KEY = "ai-daily:org_001";
const GLOBAL_KEY = "ai-global-daily";
const GLOBAL_IMAGE_KEY = "ai-global-daily-image";
const NOW = 1_700_000_000_000;

function allowedCall(remaining = 0) {
  return { allowed: true, limit: 1, remaining, retryAfterSeconds: 0 };
}

function blockedCall(retryAfterSeconds = 30) {
  return { allowed: false, limit: 1, remaining: 0, retryAfterSeconds };
}

function setUpPlan(planDailyLimit: number): void {
  mockedGetOrgPlanLimits.mockResolvedValue({
    aiRequestsPerDay: planDailyLimit,
    maxRecipientProfiles: 3,
    maxProviders: 2,
  } as unknown as Awaited<ReturnType<typeof getOrgPlanLimits>>);
}

describe("enforceAiQuota (built-in provider)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall());
  });

  it("blocks immediately when the spacing constraint is not met", async () => {
    setUpPlan(30);
    mockedCheckRateLimitWindow.mockResolvedValueOnce(blockedCall(4));

    const error = await enforceAiQuota({
      organizationId: "org_001",
      provider: "builtin",
      now: NOW,
    }).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(AiQuotaError);
    expect((error as AiQuotaError).code).toBe("TOO_FREQUENT");
    expect((error as AiQuotaError).retryAfterSeconds).toBe(4);
    expect(mockedCheckRateLimitWindow).toHaveBeenCalledTimes(1);
  });

  it("rejects organizations whose plan has no AI entitlement", async () => {
    setUpPlan(0);

    await expect(
      enforceAiQuota({ organizationId: "org_001", provider: "builtin", now: NOW }),
    ).rejects.toMatchObject({ code: "PLAN_QUOTA_EXCEEDED" });

    expect(mockedCheckRateLimitWindow).toHaveBeenCalledTimes(1);
  });

  it("checks the daily counter against the smaller of plan cap and global cap", async () => {
    setUpPlan(250);
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall(199));

    const result = await enforceAiQuota({
      organizationId: "org_001",
      provider: "builtin",
      now: NOW,
    });

    expect(result).toEqual({ limit: 200, remaining: 199 });
    const dailyOptions = mockedCheckRateLimitWindow.mock.calls.find(
      ([key]) => key === DAILY_KEY,
    )?.[1];
    expect(dailyOptions).toEqual({ limit: 200, windowSeconds: 86_400 });
  });

  it("uses the plan cap alone when it is below the global cap", async () => {
    setUpPlan(30);
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall(12));

    const result = await enforceAiQuota({
      organizationId: "org_001",
      provider: "builtin",
      now: NOW,
    });

    expect(result).toEqual({ limit: 30, remaining: 12 });
    const dailyOptions = mockedCheckRateLimitWindow.mock.calls.find(
      ([key]) => key === DAILY_KEY,
    )?.[1];
    expect(dailyOptions).toEqual({ limit: 30, windowSeconds: 86_400 });
  });

  it("throws PLAN_QUOTA_EXCEEDED when the daily allowance is exhausted", async () => {
    setUpPlan(30);
    mockedCheckRateLimitWindow
      .mockResolvedValueOnce(allowedCall())
      .mockResolvedValueOnce(blockedCall(600));

    await expect(
      enforceAiQuota({ organizationId: "org_001", provider: "builtin", now: NOW }),
    ).rejects.toMatchObject({
      code: "PLAN_QUOTA_EXCEEDED",
      retryAfterSeconds: 600,
    });
  });

  it("enforces the global built-in counter and reports GLOBAL_LIMIT_REACHED", async () => {
    setUpPlan(30);
    mockedCheckRateLimitWindow
      .mockResolvedValueOnce(allowedCall())
      .mockResolvedValueOnce(allowedCall())
      .mockResolvedValueOnce(blockedCall(3600));

    await expect(
      enforceAiQuota({ organizationId: "org_001", provider: "builtin", now: NOW }),
    ).rejects.toMatchObject({ code: "GLOBAL_LIMIT_REACHED" });

    const globalCall = mockedCheckRateLimitWindow.mock.calls.find(([key]) => key === GLOBAL_KEY);
    expect(globalCall?.[1]).toEqual({ limit: 200, windowSeconds: 86_400 });
  });
});

describe("enforceAiQuota (personal API key provider)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall());
  });

  it("skips the global counter for BYOK providers", async () => {
    setUpPlan(100);

    const result = await enforceAiQuota({
      organizationId: "org_001",
      provider: "google-gemini",
      now: NOW,
    });

    expect(result).toEqual({ limit: 100, remaining: 0 });
    const keys = mockedCheckRateLimitWindow.mock.calls.map(([key]) => key);
    expect(keys).toEqual([MINUTE_KEY, DAILY_KEY]);
    expect(keys).not.toContain(GLOBAL_KEY);
  });

  it("still enforces spacing and the plan daily cap for BYOK providers", async () => {
    setUpPlan(100);
    mockedCheckRateLimitWindow.mockResolvedValueOnce(blockedCall(3));

    await expect(
      enforceAiQuota({ organizationId: "org_001", provider: "google-gemini", now: NOW }),
    ).rejects.toMatchObject({ code: "TOO_FREQUENT" });
  });
});

describe("enforceAiQuota (pre-resolved plan limit)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall());
  });

  it("applies the supplied plan limit without re-reading the plan", async () => {
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall(4));

    const result = await enforceAiQuota({
      organizationId: "org_001",
      provider: "google-gemini",
      planDailyLimit: 5,
      now: NOW,
    });

    expect(result).toEqual({ limit: 5, remaining: 4 });
    expect(mockedGetOrgPlanLimits).not.toHaveBeenCalled();
  });

  it("rejects a zero supplied limit before the daily and global counters", async () => {
    await expect(
      enforceAiQuota({
        organizationId: "org_001",
        provider: "builtin",
        planDailyLimit: 0,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "PLAN_QUOTA_EXCEEDED" });

    expect(mockedGetOrgPlanLimits).not.toHaveBeenCalled();
    expect(mockedCheckRateLimitWindow).toHaveBeenCalledTimes(1);
  });
});

describe("consumeBuiltinGlobalAllowance", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall());
  });

  it("increments only the operator-funded global counter", async () => {
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall(41));

    const result = await consumeBuiltinGlobalAllowance(NOW);

    expect(result).toEqual({ remaining: 41 });
    expect(mockedCheckRateLimitWindow.mock.calls.map(([key]) => key)).toEqual([GLOBAL_KEY]);
    expect(mockedCheckRateLimitWindow.mock.calls[0]?.[1]).toEqual({
      limit: 200,
      windowSeconds: 86_400,
    });
    expect(mockedCheckRateLimitWindow.mock.calls[0]?.[2]).toBe(NOW);
    expect(mockedGetOrgPlanLimits).not.toHaveBeenCalled();
  });

  it("reports GLOBAL_LIMIT_REACHED when the operator allowance is exhausted", async () => {
    mockedCheckRateLimitWindow.mockResolvedValue(blockedCall(3600));

    await expect(consumeBuiltinGlobalAllowance(NOW)).rejects.toMatchObject({
      code: "GLOBAL_LIMIT_REACHED",
      retryAfterSeconds: 3600,
    });
  });

  it("defaults to the current clock", async () => {
    await consumeBuiltinGlobalAllowance();

    expect(mockedCheckRateLimitWindow.mock.calls[0]?.[2]).toBeTypeOf("number");
  });
});

describe("consumeBuiltinImageAllowance", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall());
  });

  it("uses a separate daily counter for image-bearing requests", async () => {
    mockedCheckRateLimitWindow.mockResolvedValue(allowedCall(12));

    const result = await consumeBuiltinImageAllowance(NOW);

    expect(result).toEqual({ remaining: 12 });
    expect(mockedCheckRateLimitWindow.mock.calls.map(([key]) => key)).toEqual([GLOBAL_IMAGE_KEY]);
    expect(mockedCheckRateLimitWindow.mock.calls[0]?.[1]).toEqual({
      limit: 50,
      windowSeconds: 86_400,
    });
  });

  it("reports GLOBAL_LIMIT_REACHED when the image allowance is exhausted", async () => {
    mockedCheckRateLimitWindow.mockResolvedValue(blockedCall(1800));

    await expect(consumeBuiltinImageAllowance(NOW)).rejects.toMatchObject({
      code: "GLOBAL_LIMIT_REACHED",
      retryAfterSeconds: 1800,
    });
  });

  it("does not touch the plan entitlement", async () => {
    await consumeBuiltinImageAllowance(NOW);

    expect(mockedGetOrgPlanLimits).not.toHaveBeenCalled();
  });
});
