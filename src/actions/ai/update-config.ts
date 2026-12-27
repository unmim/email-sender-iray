"use server";

import { getDb } from "@/lib/db/db";
import { aiProviderKeys, aiSettings, AI_SETTINGS_MODES } from "@/lib/db/schema";
import type { AiSettingsMode, AiSettingsProvider } from "@/lib/db/schema";
import {
  AI_PROVIDER_BUILTIN,
  getAiModel,
  getDefaultAiModel,
  isAiProviderId,
  requiresOwnAiCredentials,
} from "@/lib/ai/catalog";
import { AI_MAX_FALLBACK_TARGETS } from "@/lib/ai/config";
import type { AiTarget } from "@/lib/ai/failover";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  isOrgAdmin,
  recordAudit,
  isUniqueConstraintViolation,
} from "../_lib";
import { parseFallbackModels, serializeAiConfig } from "./shared";
import type { SerializedAiConfig } from "./shared";
import { recipientProfiles } from "@/lib/db/schema";
import { chunkForQuery } from "@/lib/db/query-chunk";
import { eq, and, inArray } from "drizzle-orm";

const MAX_ALLOWED_PROFILES = 200;

interface UpdateAiConfigInput {
  organizationId: string;
  mode?: string;
  provider?: string;
  model?: string;
  fallbackModels?: unknown;
  allowedProfileIds?: string[];
}

function validateModel(provider: string, model: string): void {
  if (!getAiModel(provider, model)) {
    throw new ActionError(
      `The AI model "${model}" is not available for this provider`,
      "VALIDATION_ERROR",
      400,
    );
  }
}

function parseRequestedFallbacks(raw: unknown): AiTarget[] {
  if (!Array.isArray(raw)) {
    throw new ActionError("fallbackModels must be a list", "VALIDATION_ERROR", 400);
  }
  if (raw.length > AI_MAX_FALLBACK_TARGETS) {
    throw new ActionError(
      `At most ${AI_MAX_FALLBACK_TARGETS} fallback models can be configured`,
      "VALIDATION_ERROR",
      400,
    );
  }
  const targets: AiTarget[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      throw new ActionError("Invalid fallback model entry", "VALIDATION_ERROR", 400);
    }
    const { provider, model } = entry as { provider?: unknown; model?: unknown };
    if (typeof provider !== "string" || typeof model !== "string") {
      throw new ActionError("Invalid fallback model entry", "VALIDATION_ERROR", 400);
    }
    if (!isAiProviderId(provider)) {
      throw new ActionError(`Unknown AI provider "${provider}"`, "VALIDATION_ERROR", 400);
    }
    validateModel(provider, model);
    const duplicate = targets.some(
      (target) => target.provider === provider && target.model === model,
    );
    if (duplicate) {
      throw new ActionError("Duplicate fallback model", "VALIDATION_ERROR", 400);
    }
    targets.push({ provider, model });
  }
  return targets;
}

function assertFallbacksAuthorized(
  primary: AiTarget,
  fallbacks: AiTarget[],
  keyedProviders: readonly string[],
): void {
  for (const fallback of fallbacks) {
    if (fallback.provider === primary.provider && fallback.model === primary.model) {
      throw new ActionError(
        "A fallback model cannot be the same as the primary model",
        "VALIDATION_ERROR",
        400,
      );
    }
    if (
      requiresOwnAiCredentials(fallback.provider) &&
      !keyedProviders.includes(fallback.provider)
    ) {
      throw new ActionError(
        `Store an API key for ${fallback.provider} before using it as a fallback`,
        "VALIDATION_ERROR",
        400,
      );
    }
  }
}

async function validateAllowedProfiles(
  organizationId: string,
  allowedProfileIds: string[],
): Promise<string[]> {
  if (allowedProfileIds.length > MAX_ALLOWED_PROFILES) {
    throw new ActionError("Invalid allowed profile list", "VALIDATION_ERROR", 400);
  }
  const uniqueIds = [...new Set(allowedProfileIds)];
  if (uniqueIds.length === 0) return uniqueIds;
  const db = getDb();
  const owned: Array<{ id: string }> = [];
  for (const group of chunkForQuery(uniqueIds, 1)) {
    const rows = await db
      .select({ id: recipientProfiles.id })
      .from(recipientProfiles)
      .where(
        and(
          eq(recipientProfiles.organizationId, organizationId),
          inArray(recipientProfiles.id, group),
        ),
      );
    owned.push(...rows);
  }
  if (owned.length !== uniqueIds.length) {
    throw new ActionError("Unknown profile in the allowed list", "VALIDATION_ERROR", 400);
  }
  return uniqueIds;
}

export async function updateAiConfig({
  organizationId,
  mode,
  provider,
  model,
  fallbackModels,
  allowedProfileIds,
}: UpdateAiConfigInput): Promise<SerializedAiConfig> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can change AI settings", "FORBIDDEN", 403);
  }

  if (mode !== undefined && !(AI_SETTINGS_MODES as readonly string[]).includes(mode)) {
    throw new ActionError("Invalid AI mode", "VALIDATION_ERROR", 400);
  }
  if (provider !== undefined && !isAiProviderId(provider)) {
    throw new ActionError("Invalid AI provider", "VALIDATION_ERROR", 400);
  }

  const [existing] = await db
    .select({
      id: aiSettings.id,
      provider: aiSettings.provider,
      model: aiSettings.model,
      fallbackModels: aiSettings.fallbackModels,
    })
    .from(aiSettings)
    .where(eq(aiSettings.organizationId, organizationId))
    .limit(1);

  const keyRows = await db
    .select({ provider: aiProviderKeys.provider })
    .from(aiProviderKeys)
    .where(eq(aiProviderKeys.organizationId, organizationId));
  const keyedProviders = keyRows.map((row) => row.provider);

  const effectiveProvider = provider ?? existing?.provider ?? AI_PROVIDER_BUILTIN;
  if (!isAiProviderId(effectiveProvider)) {
    throw new ActionError("Invalid AI provider", "VALIDATION_ERROR", 400);
  }
  const effectiveModel =
    model ??
    (provider === undefined ? (existing?.model ?? null) : null) ??
    getDefaultAiModel(effectiveProvider);
  if (!effectiveModel) {
    throw new ActionError("This AI provider has no default model", "VALIDATION_ERROR", 400);
  }
  validateModel(effectiveProvider, effectiveModel);

  const primary: AiTarget = { provider: effectiveProvider, model: effectiveModel };
  const fallbacks =
    fallbackModels === undefined
      ? parseFallbackModels(existing?.fallbackModels ?? null)
      : parseRequestedFallbacks(fallbackModels);
  assertFallbacksAuthorized(primary, fallbacks, keyedProviders);

  const allowedIds =
    allowedProfileIds === undefined
      ? undefined
      : await validateAllowedProfiles(organizationId, allowedProfileIds);

  const values = {
    mode: (mode as AiSettingsMode | undefined) ?? undefined,
    provider: (effectiveProvider as AiSettingsProvider | undefined) ?? undefined,
    model: effectiveModel,
    fallbackModels: JSON.stringify(fallbacks),
    allowedProfileIds: allowedIds === undefined ? undefined : JSON.stringify(allowedIds),
    updatedAt: new Date().toISOString(),
  };

  if (!existing) {
    try {
      await db.insert(aiSettings).values({
        organizationId,
        mode: values.mode ?? "disabled",
        provider: values.provider ?? AI_PROVIDER_BUILTIN,
        model: values.model,
        fallbackModels: values.fallbackModels,
        allowedProfileIds: values.allowedProfileIds ?? "[]",
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new ActionError("AI settings already exist", "CONFLICT", 409);
      }
      throw error;
    }
  } else {
    await db
      .update(aiSettings)
      .set(Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)))
      .where(eq(aiSettings.organizationId, organizationId));
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "ai_settings.updated",
    targetType: "ai_settings",
    targetId: organizationId,
    metadata: {
      mode: values.mode,
      provider: values.provider,
      model: values.model,
      fallbackCount: fallbacks.length,
      allowedProfilesCount: allowedIds?.length,
    },
  });

  const [settings] = await db
    .select({
      mode: aiSettings.mode,
      provider: aiSettings.provider,
      model: aiSettings.model,
      fallbackModels: aiSettings.fallbackModels,
      allowedProfileIds: aiSettings.allowedProfileIds,
    })
    .from(aiSettings)
    .where(eq(aiSettings.organizationId, organizationId))
    .limit(1);

  return serialize(serializeAiConfig(settings ?? null, keyedProviders));
}
