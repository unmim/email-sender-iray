import { anthropicAdapter } from "./anthropic";
import { builtinCloudflareAdapter } from "./builtin-cloudflare";
import { googleGeminiAdapter } from "./google-gemini";
import { openAiAdapter } from "./openai";
import {
  AI_PROVIDER_ANTHROPIC,
  AI_PROVIDER_BUILTIN,
  AI_PROVIDER_GOOGLE_GEMINI,
  AI_PROVIDER_OPENAI,
} from "./catalog";
import type { AiAdapter } from "./types";

const AI_ADAPTERS: Record<string, AiAdapter> = {
  [AI_PROVIDER_BUILTIN]: builtinCloudflareAdapter,
  [AI_PROVIDER_GOOGLE_GEMINI]: googleGeminiAdapter,
  [AI_PROVIDER_OPENAI]: openAiAdapter,
  [AI_PROVIDER_ANTHROPIC]: anthropicAdapter,
};

export function getAiAdapter(slug: string): AiAdapter | null {
  return AI_ADAPTERS[slug] ?? null;
}

export function getSupportedAiProviders(): string[] {
  return Object.keys(AI_ADAPTERS);
}
