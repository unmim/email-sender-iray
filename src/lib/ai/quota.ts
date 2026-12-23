/**
 * AI usage limits and abuse prevention.
 *
 * All counters are D1-backed through `checkRateLimitWindow` (one atomic
 * upsert per check — the returned count is the post-increment value, so
 * parallel requests cannot bypass a quota), with the per-isolate memory
 * map only as degraded fallback. Enforced limits:
 *
 * - per-business-plan daily AI requests (server-side entitlement),
 * - a global daily cap on the operator-funded built-in provider,
 * - a minimum spacing between generations per organization (anti-abuse).
 *
 * A logical generation consumes the plan and spacing counters exactly once,
 * regardless of how many provider attempts the failover chain makes. The
 * built-in provider's global counter is consumed when a built-in attempt is
 * actually about to run.
 */

import { getOrgPlanLimits } from "../plan-limits";
import { checkRateLimitWindow } from "../rate-limit";
import {
  AI_GLOBAL_DAILY_IMAGE_REQUEST_LIMIT,
  AI_GLOBAL_DAILY_REQUEST_LIMIT,
  AI_MIN_INTERVAL_SECONDS,
} from "./config";
import { AI_PROVIDER_BUILTIN } from "./catalog";

const SECONDS_PER_DAY = 24 * 60 * 60;

export type AiQuotaCode = "PLAN_QUOTA_EXCEEDED" | "GLOBAL_LIMIT_REACHED" | "TOO_FREQUENT";

export class AiQuotaError extends Error {
  readonly code: AiQuotaCode;
  readonly retryAfterSeconds: number;

  constructor(code: AiQuotaCode, retryAfterSeconds: number, message?: string) {
    super(message ?? `AI quota exceeded: ${code}`);
    this.name = "AiQuotaError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function dailyLimitForBuiltin(planDailyLimit: number): number {
  // The built-in provider is capped both by the plan entitlement and by the
  // global operator limit; the effective limit is the smaller of the two.
  return Math.min(planDailyLimit, AI_GLOBAL_DAILY_REQUEST_LIMIT);
}

export interface AiQuotaOptions {
  organizationId: string;
  provider: string;
  now?: number;
  /** Pre-resolved plan limit (jobs Worker safe path). Read here when omitted. */
  planDailyLimit?: number;
}

export interface AiQuotaEnforcement {
  limit: number;
  remaining: number;
}

async function consumeGlobalBuiltinAllowance(now: number): Promise<number> {
  const global = await checkRateLimitWindow(
    "ai-global-daily",
    {
      limit: AI_GLOBAL_DAILY_REQUEST_LIMIT,
      windowSeconds: SECONDS_PER_DAY,
    },
    now,
  );
  if (!global.allowed) {
    throw new AiQuotaError(
      "GLOBAL_LIMIT_REACHED",
      global.retryAfterSeconds,
      "The built-in AI provider is temporarily paused — you can still use a personal API key",
    );
  }
  return global.remaining;
}

/**
 * Enforces all server-side AI usage limits for one generation request.
 * Callers must invoke this before contacting any provider.
 */
export async function enforceAiQuota(options: AiQuotaOptions): Promise<AiQuotaEnforcement> {
  const { organizationId, provider } = options;
  const now = options.now ?? Date.now();

  const spacing = await checkRateLimitWindow(
    `ai-interval:${organizationId}`,
    {
      limit: 1,
      windowSeconds: AI_MIN_INTERVAL_SECONDS,
    },
    now,
  );
  if (!spacing.allowed) {
    throw new AiQuotaError(
      "TOO_FREQUENT",
      spacing.retryAfterSeconds,
      "Another AI generation is in progress — wait a moment and try again",
    );
  }

  const planDailyLimit =
    options.planDailyLimit ?? (await getOrgPlanLimits(organizationId)).aiRequestsPerDay;
  if (planDailyLimit <= 0) {
    throw new AiQuotaError(
      "PLAN_QUOTA_EXCEEDED",
      SECONDS_PER_DAY,
      "AI is not included in your plan",
    );
  }

  const effectiveDailyLimit =
    provider === AI_PROVIDER_BUILTIN ? dailyLimitForBuiltin(planDailyLimit) : planDailyLimit;

  const daily = await checkRateLimitWindow(
    `ai-daily:${organizationId}`,
    {
      limit: effectiveDailyLimit,
      windowSeconds: SECONDS_PER_DAY,
    },
    now,
  );
  if (!daily.allowed) {
    throw new AiQuotaError(
      "PLAN_QUOTA_EXCEEDED",
      daily.retryAfterSeconds,
      "Your daily AI allowance is used up — try again tomorrow",
    );
  }

  if (provider === AI_PROVIDER_BUILTIN) {
    await consumeGlobalBuiltinAllowance(now);
  }

  return { limit: effectiveDailyLimit, remaining: daily.remaining };
}

/**
 * Consumes the operator-funded daily allowance for a built-in attempt.
 *
 * Used when the organization's primary provider is a BYOK provider and the
 * built-in provider runs as an explicit fallback: the plan counter was
 * already consumed by `enforceAiQuota`, so only the global operator counter
 * needs one atomic increment.
 */
export async function consumeBuiltinGlobalAllowance(
  now: number = Date.now(),
): Promise<{ remaining: number }> {
  return { remaining: await consumeGlobalBuiltinAllowance(now) };
}

/**
 * Consumes the operator-funded daily allowance for an **image-bearing**
 * built-in attempt.
 *
 * Image tokens are billed at a much higher rate than text tokens, so the
 * multimodal path has its own counter: the general 200/day cap still
 * applies, but image requests additionally stop at
 * `AI_GLOBAL_DAILY_IMAGE_REQUEST_LIMIT` per UTC day.
 */
export async function consumeBuiltinImageAllowance(
  now: number = Date.now(),
): Promise<{ remaining: number }> {
  const global = await checkRateLimitWindow(
    "ai-global-daily-image",
    {
      limit: AI_GLOBAL_DAILY_IMAGE_REQUEST_LIMIT,
      windowSeconds: SECONDS_PER_DAY,
    },
    now,
  );
  if (!global.allowed) {
    throw new AiQuotaError(
      "GLOBAL_LIMIT_REACHED",
      global.retryAfterSeconds,
      "The built-in AI image allowance for today is used up — attach images with a personal API key instead",
    );
  }
  return { remaining: global.remaining };
}
