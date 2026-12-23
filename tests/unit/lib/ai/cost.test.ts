import { describe, it, expect } from "vitest";

import { estimateAiCost, UNKNOWN_AI_COST } from "@/lib/ai/cost";

describe("estimateAiCost", () => {
  it("converts catalog list prices and tokens into micro-USD", () => {
    const estimate = estimateAiCost("openai", "gpt-6-luna", {
      inputTokens: 1_000,
      outputTokens: 500,
      totalTokens: 1_500,
    });

    expect(estimate).toEqual({
      estimatedMicroUsd: 350,
      basis: "catalog_list_price",
      pricingAsOf: "2026-11-13",
    });
  });

  it("uses the provider-specific price for the selected model", () => {
    const cheap = estimateAiCost("anthropic", "claude-haiku-5-5", {
      inputTokens: 10_000,
      outputTokens: 2_000,
      totalTokens: 12_000,
    });
    const expensive = estimateAiCost("anthropic", "claude-sonnet-5-5", {
      inputTokens: 10_000,
      outputTokens: 2_000,
      totalTokens: 12_000,
    });

    expect(cheap.estimatedMicroUsd).toBe(2_000);
    expect(expensive.estimatedMicroUsd).toBe(40_000);
  });

  it("stays unknown when the catalog publishes no price", () => {
    expect(
      estimateAiCost("builtin", "@cf/meta/llama-3.1-8b-instruct-fp8-fast", {
        inputTokens: 100,
        outputTokens: 100,
        totalTokens: 200,
      }),
    ).toEqual(UNKNOWN_AI_COST);
  });

  it("stays unknown for a model outside the catalog", () => {
    expect(
      estimateAiCost("openai", "gpt-2", { inputTokens: 10, outputTokens: 10, totalTokens: 20 }),
    ).toEqual(UNKNOWN_AI_COST);
  });

  it("reports an unknown amount but a known pricing date when usage is missing", () => {
    const estimate = estimateAiCost("openai", "gpt-6-luna", {
      inputTokens: null,
      outputTokens: 10,
      totalTokens: null,
    });

    expect(estimate.estimatedMicroUsd).toBeNull();
    expect(estimate.basis).toBe("unknown");
    expect(estimate.pricingAsOf).toBe("2026-11-13");
  });

  it("never reports zero for an unknown cost", () => {
    expect(
      estimateAiCost("builtin", "@cf/meta/llama-3.1-8b-instruct-fp8-fast", {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      }).estimatedMicroUsd,
    ).toBeNull();
  });
});
