"use server";

import { getDb } from "@/lib/db/db";
import { aiProviderKeys, aiSettings } from "@/lib/db/schema";
import {
  AI_PROVIDER_BUILTIN,
  getDefaultAiModel,
  getAiProvider,
  isAiProviderId,
  requiresOwnAiCredentials,
} from "@/lib/ai/catalog";
import { ActionError, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { encrypt } from "@/lib/encryption";
import { parseFallbackModels } from "./shared";
import { eq, and } from "drizzle-orm";

interface SaveAiApiKeyInput {
  organizationId: string;
  provider: string;
  apiKey: string;
}

const KEY_MIN_LENGTH = 16;
const KEY_MAX_LENGTH = 200;

function validateApiKey(raw: string): string {
  const apiKey = raw.trim();
  if (!apiKey) {
    throw new ActionError("An API key is required", "VALIDATION_ERROR", 400);
  }
  if (apiKey.length < KEY_MIN_LENGTH || apiKey.length > KEY_MAX_LENGTH) {
    throw new ActionError("The API key length looks invalid", "VALIDATION_ERROR", 400);
  }
  return apiKey;
}

function assertKeyProvider(provider: string): void {
  if (!isAiProviderId(provider) || !requiresOwnAiCredentials(provider)) {
    throw new ActionError("Unsupported AI provider for personal API keys", "VALIDATION_ERROR", 400);
  }
}

export async function saveAiApiKey({
  organizationId,
  provider,
  apiKey,
}: SaveAiApiKeyInput): Promise<{ saved: boolean }> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  assertKeyProvider(provider);

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage AI API keys", "FORBIDDEN", 403);
  }

  const sanitized = validateApiKey(apiKey);
  const encrypted = await encrypt(sanitized);

  const [existing] = await db
    .select({ id: aiProviderKeys.id })
    .from(aiProviderKeys)
    .where(
      and(eq(aiProviderKeys.organizationId, organizationId), eq(aiProviderKeys.provider, provider)),
    )
    .limit(1);

  if (existing) {
    await db
      .update(aiProviderKeys)
      .set({ encryptedApiKey: encrypted, updatedAt: new Date().toISOString() })
      .where(eq(aiProviderKeys.id, existing.id));
  } else {
    await db.insert(aiProviderKeys).values({
      organizationId,
      provider,
      encryptedApiKey: encrypted,
    });
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: existing ? "ai_key.replaced" : "ai_key.saved",
    targetType: "ai_provider_key",
    targetId: provider,
    metadata: { provider, displayName: getAiProvider(provider)?.label ?? provider },
  });

  return { saved: true };
}

export async function deleteAiApiKey(
  organizationId: string,
  provider: string,
): Promise<{ deleted: boolean }> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  assertKeyProvider(provider);

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage AI API keys", "FORBIDDEN", 403);
  }

  const [settings] = await db
    .select({
      provider: aiSettings.provider,
      model: aiSettings.model,
      fallbackModels: aiSettings.fallbackModels,
    })
    .from(aiSettings)
    .where(eq(aiSettings.organizationId, organizationId))
    .limit(1);

  const [result] = await db
    .delete(aiProviderKeys)
    .where(
      and(eq(aiProviderKeys.organizationId, organizationId), eq(aiProviderKeys.provider, provider)),
    )
    .returning({ id: aiProviderKeys.id });

  if (!result) {
    throw new ActionError("No personal API key stored for this provider", "NOT_FOUND", 404);
  }

  let providerReset = false;
  if (settings) {
    const fallbacks = parseFallbackModels(settings.fallbackModels).filter(
      (fallback) => fallback.provider !== provider,
    );
    providerReset = settings.provider === provider;
    const nextProvider = providerReset ? AI_PROVIDER_BUILTIN : settings.provider;
    await db
      .update(aiSettings)
      .set({
        provider: nextProvider,
        model: providerReset ? getDefaultAiModel(nextProvider) : settings.model,
        fallbackModels: JSON.stringify(fallbacks),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(aiSettings.organizationId, organizationId));
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "ai_key.deleted",
    targetType: "ai_provider_key",
    targetId: provider,
    metadata: { provider, providerReset },
  });

  return { deleted: true };
}
