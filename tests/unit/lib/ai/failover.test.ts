import { describe, it, expect } from "vitest";

import {
  AI_BACKOFF_BASE_MS,
  AI_BACKOFF_MAX_MS,
  AI_MAX_ATTEMPTS,
  AI_MAX_RETRY_AFTER_WAIT_SECONDS,
  AI_TOTAL_GENERATION_BUDGET_MS,
} from "@/lib/ai/config";
import {
  computeBackoffMs,
  hasGenerationBudgetRemaining,
  isFailoverEligible,
  resolveAiTargets,
  shouldStopForRetryAfter,
} from "@/lib/ai/failover";
import { AiGenerationError, type AiAdapterErrorCode } from "@/lib/ai/types";

const PRIMARY = { provider: "openai", model: "gpt-6-luna" };
const GEMINI = { provider: "google-gemini", model: "gemini-3.5-flash-lite" };
const CLAUDE = { provider: "anthropic", model: "claude-haiku-5-5" };
const BUILTIN = { provider: "builtin", model: "@cf/meta/llama-3.1-8b-instruct-fp8-fast" };

describe("isFailoverEligible", () => {
  it.each([
    ["RATE_LIMITED", true],
    ["OVERLOADED", true],
    ["UNAVAILABLE", true],
    ["MALFORMED", true],
    ["AUTH_FAILED", false],
    ["INSUFFICIENT_QUOTA", false],
    ["INVALID_REQUEST", false],
    ["PERMISSION_DENIED", false],
    ["TIMEOUT", false],
    ["NETWORK", false],
    ["BINDING_MISSING", false],
  ] as const)("returns %s for %s", (code, expected) => {
    expect(isFailoverEligible(code as AiAdapterErrorCode)).toBe(expected);
  });
});

describe("resolveAiTargets", () => {
  it("returns only the primary when no fallback is configured", () => {
    expect(resolveAiTargets(PRIMARY)).toEqual([PRIMARY]);
  });

  it("keeps the configured fallback order", () => {
    expect(resolveAiTargets(PRIMARY, [GEMINI, CLAUDE])).toEqual([PRIMARY, GEMINI, CLAUDE]);
  });

  it("drops duplicate targets", () => {
    expect(resolveAiTargets(PRIMARY, [GEMINI, GEMINI])).toEqual([PRIMARY, GEMINI]);
  });

  it("caps the chain at the attempt limit", () => {
    const targets = resolveAiTargets(PRIMARY, [GEMINI, CLAUDE, BUILTIN, PRIMARY]);

    expect(targets).toHaveLength(AI_MAX_ATTEMPTS);
    expect(targets.map((target) => target.provider)).toEqual([
      "openai",
      "google-gemini",
      "anthropic",
    ]);
  });

  it("rejects an unsupported primary provider", () => {
    expect(() => resolveAiTargets({ provider: "deepseek", model: "deepseek-chat" })).toThrow(
      AiGenerationError,
    );
  });

  it("rejects a model that is not in the catalog", () => {
    expect(() => resolveAiTargets(PRIMARY, [{ provider: "openai", model: "gpt-2" }])).toThrow(
      /not supported/,
    );
  });
});

describe("computeBackoffMs", () => {
  it("waits the provider-supplied Retry-After when it is short", () => {
    expect(computeBackoffMs(0, 2)).toBe(2_000);
  });

  it("caps a long Retry-After at the wait ceiling", () => {
    expect(computeBackoffMs(0, AI_MAX_RETRY_AFTER_WAIT_SECONDS + 30)).toBe(
      AI_MAX_RETRY_AFTER_WAIT_SECONDS * 1000,
    );
  });

  it("uses exponential backoff with jitter when no Retry-After is supplied", () => {
    expect(computeBackoffMs(0, null, () => 0)).toBe(AI_BACKOFF_BASE_MS / 2);
    expect(computeBackoffMs(0, null, () => 1)).toBe(AI_BACKOFF_BASE_MS);
    expect(computeBackoffMs(5, null, () => 1)).toBe(AI_BACKOFF_MAX_MS);
  });

  it("ignores a zero Retry-After", () => {
    expect(computeBackoffMs(1, 0, () => 1)).toBe(AI_BACKOFF_BASE_MS * 2);
  });
});

describe("shouldStopForRetryAfter", () => {
  it("stops when the provider asks for a wait longer than the ceiling", () => {
    expect(shouldStopForRetryAfter(AI_MAX_RETRY_AFTER_WAIT_SECONDS + 1)).toBe(true);
  });

  it("continues for a short or absent wait", () => {
    expect(shouldStopForRetryAfter(AI_MAX_RETRY_AFTER_WAIT_SECONDS)).toBe(false);
    expect(shouldStopForRetryAfter(null)).toBe(false);
  });
});

describe("hasGenerationBudgetRemaining", () => {
  it("is true inside the total budget", () => {
    expect(hasGenerationBudgetRemaining(1_000, 1_000 + AI_TOTAL_GENERATION_BUDGET_MS - 1)).toBe(
      true,
    );
  });

  it("is false once the budget is exhausted", () => {
    expect(hasGenerationBudgetRemaining(1_000, 1_000 + AI_TOTAL_GENERATION_BUDGET_MS)).toBe(false);
  });
});
