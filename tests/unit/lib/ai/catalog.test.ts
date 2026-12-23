import { describe, it, expect } from "vitest";

import {
  AI_PROVIDER_ANTHROPIC,
  AI_PROVIDER_BUILTIN,
  AI_PROVIDER_CATALOG,
  AI_PROVIDER_GOOGLE_GEMINI,
  AI_PROVIDER_IDS,
  AI_PROVIDER_OPENAI,
  aiModelSupportsImages,
  findAiModelDescriptor,
  getAiModel,
  getAiProvider,
  getDefaultAiModel,
  isAiModelAvailable,
  isAiProviderId,
  listAiModels,
  listAiProviders,
  listImageCapableAiProviders,
  requiresOwnAiCredentials,
} from "@/lib/ai/catalog";

describe("AI provider catalog", () => {
  it("lists every supported provider exactly once", () => {
    const ids = listAiProviders().map((provider) => provider.id);

    expect(ids).toEqual([...AI_PROVIDER_IDS]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      AI_PROVIDER_BUILTIN,
      AI_PROVIDER_GOOGLE_GEMINI,
      AI_PROVIDER_OPENAI,
      AI_PROVIDER_ANTHROPIC,
    ]);
  });

  it("exposes a default model that exists in the provider's own model list", () => {
    for (const provider of AI_PROVIDER_CATALOG) {
      expect(provider.models.length).toBeGreaterThan(0);
      expect(getAiModel(provider.id, provider.defaultModel)).not.toBeNull();
    }
  });

  it("never lists the same model id twice inside a provider", () => {
    for (const provider of AI_PROVIDER_CATALOG) {
      const ids = provider.models.map((model) => model.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("marks only the built-in provider as operator-funded", () => {
    expect(requiresOwnAiCredentials(AI_PROVIDER_BUILTIN)).toBe(false);
    expect(requiresOwnAiCredentials(AI_PROVIDER_GOOGLE_GEMINI)).toBe(true);
    expect(requiresOwnAiCredentials(AI_PROVIDER_OPENAI)).toBe(true);
    expect(requiresOwnAiCredentials(AI_PROVIDER_ANTHROPIC)).toBe(true);
    expect(requiresOwnAiCredentials("deepseek")).toBe(false);
  });

  it("exposes credential metadata only for BYOK providers", () => {
    for (const provider of AI_PROVIDER_CATALOG) {
      if (provider.requiresOwnCredentials) {
        expect(provider.credentialLabel).toBeTruthy();
        expect(provider.credentialUrl).toMatch(/^https:\/\//);
      } else {
        expect(provider.credentialLabel).toBeNull();
        expect(provider.credentialUrl).toBeNull();
      }
    }
  });

  it("publishes positive list prices when a price is known", () => {
    for (const provider of AI_PROVIDER_CATALOG) {
      for (const model of provider.models) {
        if (!model.pricing) continue;
        expect(model.pricing.inputUsdPerMillionTokens).toBeGreaterThan(0);
        expect(model.pricing.outputUsdPerMillionTokens).toBeGreaterThan(0);
        expect(model.pricing.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });

  it("keeps the built-in model unpriced (operator-funded, not per token)", () => {
    expect(
      getAiModel(AI_PROVIDER_BUILTIN, getDefaultAiModel(AI_PROVIDER_BUILTIN) ?? "")?.pricing,
    ).toBeNull();
  });

  it("recognizes supported providers and rejects unknown ones", () => {
    expect(isAiProviderId(AI_PROVIDER_OPENAI)).toBe(true);
    expect(isAiProviderId("deepseek")).toBe(false);
    expect(isAiProviderId("")).toBe(false);
  });

  it("resolves providers, models, and defaults by id", () => {
    expect(getAiProvider(AI_PROVIDER_ANTHROPIC)?.label).toBe("Anthropic Claude");
    expect(getAiProvider("deepseek")).toBeNull();
    expect(getDefaultAiModel(AI_PROVIDER_OPENAI)).toBe("gpt-6-luna");
    expect(getDefaultAiModel("deepseek")).toBeNull();
    expect(listAiModels(AI_PROVIDER_OPENAI).map((model) => model.id)).toContain("gpt-6.1-terra");
    expect(listAiModels("deepseek")).toEqual([]);
  });

  it("validates that a model belongs to the given provider", () => {
    expect(isAiModelAvailable(AI_PROVIDER_OPENAI, "gpt-6-luna")).toBe(true);
    expect(isAiModelAvailable(AI_PROVIDER_OPENAI, "claude-haiku-5-5")).toBe(false);
    expect(findAiModelDescriptor(AI_PROVIDER_ANTHROPIC, "claude-sonnet-5-5")?.label).toBe(
      "Claude Sonnet 5.5",
    );
    expect(findAiModelDescriptor(AI_PROVIDER_ANTHROPIC, null)).toBeNull();
    expect(findAiModelDescriptor(AI_PROVIDER_ANTHROPIC, "unknown")).toBeNull();
  });

  it("marks the built-in text model as unable to read images", () => {
    expect(
      aiModelSupportsImages(AI_PROVIDER_BUILTIN, "@cf/meta/llama-3.1-8b-instruct-fp8-fast"),
    ).toBe(false);
  });

  it("marks the built-in vision model as able to read images", () => {
    expect(
      aiModelSupportsImages(AI_PROVIDER_BUILTIN, "@cf/meta/llama-3.2-11b-vision-instruct"),
    ).toBe(true);
  });

  it("reports no image support for an unknown model", () => {
    expect(aiModelSupportsImages(AI_PROVIDER_OPENAI, "not-a-model")).toBe(false);
  });

  it("lists every provider that has at least one image-capable model", () => {
    const ids = listImageCapableAiProviders().map((provider) => provider.id);

    expect(ids).toEqual([
      AI_PROVIDER_BUILTIN,
      AI_PROVIDER_GOOGLE_GEMINI,
      AI_PROVIDER_OPENAI,
      AI_PROVIDER_ANTHROPIC,
    ]);
  });

  it("keeps the built-in vision model unpriced (operator-funded)", () => {
    expect(
      getAiModel(AI_PROVIDER_BUILTIN, "@cf/meta/llama-3.2-11b-vision-instruct")?.pricing,
    ).toBeNull();
  });
});
