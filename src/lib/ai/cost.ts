/**
 * Cost estimation for AI generations.
 *
 * Estimates are computed from the provider-reported token counts and the
 * catalog's list price. They are *estimates only*: ESIray does not bill these
 * amounts to customers, and a missing token count or missing price yields
 * `null` — never `0`, which would falsely imply a free generation.
 */

import { getAiModel } from "./catalog";
import type { AiUsage } from "./types";

export interface AiCostEstimate {
  estimatedMicroUsd: number | null;
  basis: "catalog_list_price" | "unknown";
  pricingAsOf: string | null;
}

export const UNKNOWN_AI_COST: AiCostEstimate = {
  estimatedMicroUsd: null,
  basis: "unknown",
  pricingAsOf: null,
};

export function estimateAiCost(
  providerId: string,
  modelId: string,
  usage: AiUsage,
): AiCostEstimate {
  const pricing = getAiModel(providerId, modelId)?.pricing ?? null;
  if (!pricing) return UNKNOWN_AI_COST;
  const { inputTokens, outputTokens } = usage;
  if (inputTokens === null || outputTokens === null) {
    return { estimatedMicroUsd: null, basis: "unknown", pricingAsOf: pricing.asOf };
  }
  const microUsd =
    inputTokens * pricing.inputUsdPerMillionTokens +
    outputTokens * pricing.outputUsdPerMillionTokens;
  return {
    estimatedMicroUsd: Math.round(microUsd),
    basis: "catalog_list_price",
    pricingAsOf: pricing.asOf,
  };
}
