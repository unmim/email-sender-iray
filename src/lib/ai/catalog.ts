/**
 * Provider and model catalog — the single source of truth for which AI
 * providers and models ESIray supports.
 *
 * This module is intentionally dependency-free so it can be imported by
 * client components (Settings/Compose), server actions, the jobs Worker, and
 * the database schema without pulling Drizzle, React, or fetch code.
 *
 * Maintenance: model ids, context/output limits, and pricing were last
 * verified against the providers' official documentation on 2026-11-13.
 * Pricing is metadata for cost *estimates* only — it is never used for
 * customer billing, and an unknown price stays `null` rather than `0`.
 */

export const AI_PROVIDER_BUILTIN = "builtin";
export const AI_PROVIDER_GOOGLE_GEMINI = "google-gemini";
export const AI_PROVIDER_OPENAI = "openai";
export const AI_PROVIDER_ANTHROPIC = "anthropic";

export const AI_PROVIDER_IDS = [
  AI_PROVIDER_BUILTIN,
  AI_PROVIDER_GOOGLE_GEMINI,
  AI_PROVIDER_OPENAI,
  AI_PROVIDER_ANTHROPIC,
] as const;

export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export const AI_PRICING_VERIFIED_AT = "2026-11-13";

export interface AiModelPricing {
  readonly inputUsdPerMillionTokens: number;
  readonly outputUsdPerMillionTokens: number;
  readonly asOf: string;
}

export interface AiModelDescriptor {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly contextWindowTokens: number | null;
  readonly maxOutputTokens: number | null;
  /** `null` when the provider publishes no per-token price for this model. */
  readonly pricing: AiModelPricing | null;
  /** True when the model accepts image input (Phase FB multimodal context). */
  readonly supportsImageInput: boolean;
}

export interface AiProviderDescriptor {
  readonly id: AiProviderId;
  readonly label: string;
  readonly description: string;
  readonly requiresOwnCredentials: boolean;
  readonly credentialLabel: string | null;
  readonly credentialPlaceholder: string | null;
  readonly credentialUrl: string | null;
  readonly defaultModel: string;
  readonly models: readonly AiModelDescriptor[];
}

const OPENAI_PRICING_AS_OF = AI_PRICING_VERIFIED_AT;

export const AI_PROVIDER_CATALOG: readonly AiProviderDescriptor[] = [
  {
    id: AI_PROVIDER_BUILTIN,
    label: "ESIray built-in",
    description: "Cloudflare Workers AI, funded by ESIray. No account or key required.",
    requiresOwnCredentials: false,
    credentialLabel: null,
    credentialPlaceholder: null,
    credentialUrl: null,
    defaultModel: "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
    models: [
      {
        id: "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
        label: "Llama 3.1 8B Instruct (FP8 fast)",
        description:
          "Small instruction model for short email drafts. Costs Cloudflare Neurons from the operator's free allocation, not tokens billed to you.",
        contextWindowTokens: null,
        maxOutputTokens: null,
        pricing: null,
        supportsImageInput: false,
      },
      {
        id: "@cf/meta/llama-3.2-11b-vision-instruct",
        label: "Llama 3.2 11B Vision",
        description:
          "Vision model that can read attached images (logo, product photo, reference). Free-allocation eligible (not on Cloudflare's paid-model list). Published rate as of 2026-11-14: $0.049/M input tokens, $0.676/M output tokens. Cloudflare requires a one-time Meta licence acceptance per account before the model answers.",
        contextWindowTokens: 128_000,
        maxOutputTokens: null,
        pricing: null,
        supportsImageInput: true,
      },
    ],
  },
  {
    id: AI_PROVIDER_GOOGLE_GEMINI,
    label: "Google Gemini",
    description: "Google AI Studio key. Google applies your quota and bills your Google account.",
    requiresOwnCredentials: true,
    credentialLabel: "Google Gemini API key",
    credentialPlaceholder: "AIza…",
    credentialUrl: "https://aistudio.google.com/apikey",
    defaultModel: "gemini-3.5-flash-lite",
    models: [
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite",
        description: "Fastest, most cost-effective Gemini 3.5 model for high-throughput drafting.",
        contextWindowTokens: 1_048_576,
        maxOutputTokens: 65_536,
        pricing: {
          inputUsdPerMillionTokens: 0.3,
          outputUsdPerMillionTokens: 2.5,
          asOf: AI_PRICING_VERIFIED_AT,
        },
        supportsImageInput: true,
      },
      {
        id: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        description: "More capable Flash model for longer or more complex instructions.",
        contextWindowTokens: 1_048_576,
        maxOutputTokens: 65_536,
        pricing: {
          inputUsdPerMillionTokens: 0.75,
          outputUsdPerMillionTokens: 3.75,
          asOf: AI_PRICING_VERIFIED_AT,
        },
        supportsImageInput: true,
      },
    ],
  },
  {
    id: AI_PROVIDER_OPENAI,
    label: "OpenAI",
    description: "OpenAI platform key. Usage is billed by OpenAI to your account.",
    requiresOwnCredentials: true,
    credentialLabel: "OpenAI API key",
    credentialPlaceholder: "sk-…",
    credentialUrl: "https://platform.openai.com/api-keys",
    defaultModel: "gpt-6-luna",
    models: [
      {
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        description: "Efficient, low-cost model for focused, high-volume drafting.",
        contextWindowTokens: 1_050_000,
        maxOutputTokens: 128_000,
        pricing: {
          inputUsdPerMillionTokens: 0.1,
          outputUsdPerMillionTokens: 0.5,
          asOf: OPENAI_PRICING_AS_OF,
        },
        supportsImageInput: true,
      },
      {
        id: "gpt-6.1-terra",
        label: "GPT-6.1 Terra",
        description: "Balanced model for clearer, more natural longer-form writing.",
        contextWindowTokens: null,
        maxOutputTokens: null,
        pricing: {
          inputUsdPerMillionTokens: 1,
          outputUsdPerMillionTokens: 5,
          asOf: OPENAI_PRICING_AS_OF,
        },
        supportsImageInput: true,
      },
      {
        id: "gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        description: "Higher-intelligence model for complex instructions at a higher price.",
        contextWindowTokens: null,
        maxOutputTokens: null,
        pricing: {
          inputUsdPerMillionTokens: 2,
          outputUsdPerMillionTokens: 10,
          asOf: OPENAI_PRICING_AS_OF,
        },
        supportsImageInput: true,
      },
    ],
  },
  {
    id: AI_PROVIDER_ANTHROPIC,
    label: "Anthropic Claude",
    description: "Anthropic Console key. Usage is billed by Anthropic to your account.",
    requiresOwnCredentials: true,
    credentialLabel: "Anthropic API key",
    credentialPlaceholder: "sk-ant-…",
    credentialUrl: "https://console.anthropic.com/settings/keys",
    defaultModel: "claude-haiku-5-5",
    models: [
      {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        description: "Fast, low-cost model for high-volume drafting and rewriting.",
        contextWindowTokens: 1_000_000,
        maxOutputTokens: 128_000,
        pricing: {
          inputUsdPerMillionTokens: 0.1,
          outputUsdPerMillionTokens: 0.5,
          asOf: AI_PRICING_VERIFIED_AT,
        },
        supportsImageInput: true,
      },
      {
        id: "claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
        description: "Stronger writing quality at a higher per-token price.",
        contextWindowTokens: 1_000_000,
        maxOutputTokens: 128_000,
        pricing: {
          inputUsdPerMillionTokens: 2,
          outputUsdPerMillionTokens: 10,
          asOf: AI_PRICING_VERIFIED_AT,
        },
        supportsImageInput: true,
      },
    ],
  },
] as const;

const PROVIDERS_BY_ID = new Map<string, AiProviderDescriptor>(
  AI_PROVIDER_CATALOG.map((provider) => [provider.id, provider]),
);

export function listAiProviders(): readonly AiProviderDescriptor[] {
  return AI_PROVIDER_CATALOG;
}

export function isAiProviderId(value: string): value is AiProviderId {
  return PROVIDERS_BY_ID.has(value);
}

export function getAiProvider(id: string): AiProviderDescriptor | null {
  return PROVIDERS_BY_ID.get(id) ?? null;
}

export function getDefaultAiModel(providerId: string): string | null {
  return getAiProvider(providerId)?.defaultModel ?? null;
}

export function getAiModel(providerId: string, modelId: string): AiModelDescriptor | null {
  const provider = getAiProvider(providerId);
  return provider?.models.find((model) => model.id === modelId) ?? null;
}

export function isAiModelAvailable(providerId: string, modelId: string): boolean {
  return getAiModel(providerId, modelId) !== null;
}

/**
 * True when the model accepts image input. Used by the multimodal path to
 * decide whether a target may receive the selected attachments (FB.2).
 */
export function aiModelSupportsImages(providerId: string, modelId: string): boolean {
  return getAiModel(providerId, modelId)?.supportsImageInput ?? false;
}

export function listAiModels(providerId: string): readonly AiModelDescriptor[] {
  return getAiProvider(providerId)?.models ?? [];
}

/** Providers that have at least one image-capable model (Phase FB). */
export function listImageCapableAiProviders(): readonly AiProviderDescriptor[] {
  return AI_PROVIDER_CATALOG.filter((provider) =>
    provider.models.some((model) => model.supportsImageInput),
  );
}

export function requiresOwnAiCredentials(providerId: string): boolean {
  return getAiProvider(providerId)?.requiresOwnCredentials ?? false;
}

export function findAiModelDescriptor(
  providerId: string,
  modelId: string | null | undefined,
): AiModelDescriptor | null {
  if (!modelId) return null;
  return getAiModel(providerId, modelId);
}
