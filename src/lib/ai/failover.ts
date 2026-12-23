/**
 * AI failover policy.
 *
 * This is deliberately separate from the email-provider failover: an AI
 * generation must never be replayed speculatively, because a retry can bill
 * the organization twice or disclose the same context to a second provider.
 *
 * Policy:
 * - Failover is opt-in. An empty fallback list means one attempt.
 * - Only transient provider failures are eligible.
 * - A timeout or network error is ambiguous (the provider may have completed
 *   the generation) and is never replayed.
 * - Each target is attempted at most once; the chain is capped by
 *   `AI_MAX_ATTEMPTS` and a total time budget.
 * - A provider-supplied `Retry-After` longer than the wait cap stops the
 *   chain instead of stalling the request.
 */

import {
  AI_BACKOFF_BASE_MS,
  AI_BACKOFF_MAX_MS,
  AI_MAX_ATTEMPTS,
  AI_MAX_RETRY_AFTER_WAIT_SECONDS,
  AI_TOTAL_GENERATION_BUDGET_MS,
} from "./config";
import { getAiModel, isAiProviderId } from "./catalog";
import { AiGenerationError, type AiAdapterErrorCode } from "./types";

export interface AiTarget {
  provider: string;
  model: string;
}

const FAILOVER_ELIGIBLE: ReadonlySet<AiAdapterErrorCode> = new Set<AiAdapterErrorCode>([
  "RATE_LIMITED",
  "OVERLOADED",
  "UNAVAILABLE",
  "MALFORMED",
]);

export function isFailoverEligible(code: AiAdapterErrorCode): boolean {
  return FAILOVER_ELIGIBLE.has(code);
}

function assertSupportedTarget(target: AiTarget, role: string): void {
  if (!isAiProviderId(target.provider) || !getAiModel(target.provider, target.model)) {
    throw new AiGenerationError(
      "INVALID_CONFIG",
      `The ${role} AI model "${target.provider}/${target.model}" is not supported. Choose a supported provider and model in Settings → AI assistant.`,
    );
  }
}

export function resolveAiTargets(
  primary: AiTarget,
  fallbacks: readonly AiTarget[] = [],
): AiTarget[] {
  assertSupportedTarget(primary, "primary");
  const targets: AiTarget[] = [primary];
  for (const fallback of fallbacks) {
    if (targets.length >= AI_MAX_ATTEMPTS) break;
    assertSupportedTarget(fallback, "fallback");
    const duplicate = targets.some(
      (target) => target.provider === fallback.provider && target.model === fallback.model,
    );
    if (!duplicate) targets.push(fallback);
  }
  return targets;
}

export function computeBackoffMs(
  attemptIndex: number,
  retryAfterSeconds: number | null,
  random: () => number = Math.random,
): number {
  if (retryAfterSeconds !== null && retryAfterSeconds > 0) {
    return Math.min(retryAfterSeconds * 1000, AI_MAX_RETRY_AFTER_WAIT_SECONDS * 1000);
  }
  const exponential = Math.min(AI_BACKOFF_BASE_MS * 2 ** attemptIndex, AI_BACKOFF_MAX_MS);
  return Math.round(exponential * (0.5 + random() / 2));
}

export function shouldStopForRetryAfter(retryAfterSeconds: number | null): boolean {
  return retryAfterSeconds !== null && retryAfterSeconds > AI_MAX_RETRY_AFTER_WAIT_SECONDS;
}

export function hasGenerationBudgetRemaining(startedAt: number, now: number = Date.now()): boolean {
  return now - startedAt < AI_TOTAL_GENERATION_BUDGET_MS;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
