import { AI_SETTINGS_MODES } from "@/lib/db/schema/ai-settings";
import {
  AI_PROVIDER_BUILTIN,
  getAiModel,
  getDefaultAiModel,
  isAiProviderId,
} from "@/lib/ai/catalog";
import type { AiProviderId } from "@/lib/ai/catalog";
import type { AiTarget } from "@/lib/ai/failover";
import {
  inspectAiModelTargets,
  parseAllowedProfileIds as readAllowedProfileIds,
} from "@/lib/ai/settings";

export interface SerializedAiConfig {
  mode: (typeof AI_SETTINGS_MODES)[number];
  provider: AiProviderId;
  model: string;
  fallbackModels: AiTarget[];
  invalidFallbackModels: string[];
  allowedProfileIds: string[];
  hasPersonalKey: boolean;
  keyedProviders: string[];
}

export {
  AI_ERROR_CODES,
  PROVIDER_ERROR_CODES,
  PROVIDER_ERROR_STATUS,
  mapAiGenerationError,
  mapAiProviderError,
  mapAiQuotaError,
} from "@/lib/ai/errors";

export { parseAllowedProfileIds } from "@/lib/ai/settings";
export { parseAiModelTargets as parseFallbackModels } from "@/lib/ai/settings";

export function serializeAiConfig(
  settings: {
    mode: string;
    provider: string;
    model: string | null;
    fallbackModels: string;
    allowedProfileIds: string;
  } | null,
  keyedProviders: string[],
): SerializedAiConfig {
  const mode = (AI_SETTINGS_MODES as readonly string[]).includes(settings?.mode ?? "")
    ? (settings?.mode as SerializedAiConfig["mode"])
    : "disabled";
  const provider: AiProviderId = isAiProviderId(settings?.provider ?? "")
    ? (settings?.provider as AiProviderId)
    : AI_PROVIDER_BUILTIN;
  const storedModel = settings?.model ?? null;
  const model =
    storedModel && getAiModel(provider, storedModel)
      ? storedModel
      : (getDefaultAiModel(provider) ?? "");
  const fallbacks = inspectAiModelTargets(settings?.fallbackModels ?? null);
  return {
    mode,
    provider,
    model,
    fallbackModels: fallbacks.targets,
    invalidFallbackModels: fallbacks.invalid,
    allowedProfileIds: readAllowedProfileIds(settings?.allowedProfileIds ?? null),
    hasPersonalKey: keyedProviders.length > 0,
    keyedProviders: [...keyedProviders],
  };
}
