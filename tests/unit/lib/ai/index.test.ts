import { describe, it, expect } from "vitest";

import { getAiAdapter, getSupportedAiProviders } from "@/lib/ai";
import {
  AI_PROVIDER_ANTHROPIC,
  AI_PROVIDER_BUILTIN,
  AI_PROVIDER_GOOGLE_GEMINI,
  AI_PROVIDER_OPENAI,
} from "@/lib/ai/catalog";

describe("AI adapter registry", () => {
  it("resolves the built-in Cloudflare adapter without own credentials", () => {
    const adapter = getAiAdapter(AI_PROVIDER_BUILTIN);
    expect(adapter).not.toBeNull();
    expect(adapter?.slug).toBe("builtin");
    expect(adapter?.requiresOwnCredentials).toBe(false);
  });

  it.each([
    [AI_PROVIDER_GOOGLE_GEMINI, "google-gemini"],
    [AI_PROVIDER_OPENAI, "openai"],
    [AI_PROVIDER_ANTHROPIC, "anthropic"],
  ])("resolves the %s adapter as BYOK", (providerId, slug) => {
    const adapter = getAiAdapter(providerId);
    expect(adapter).not.toBeNull();
    expect(adapter?.slug).toBe(slug);
    expect(adapter?.requiresOwnCredentials).toBe(true);
  });

  it("returns null for an unknown provider slug", () => {
    expect(getAiAdapter("deepseek")).toBeNull();
    expect(getAiAdapter("")).toBeNull();
  });

  it("lists exactly the supported provider slugs", () => {
    expect(getSupportedAiProviders().sort()).toEqual([
      "anthropic",
      "builtin",
      "google-gemini",
      "openai",
    ]);
  });
});
