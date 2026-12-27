"use server";

import { getDb } from "@/lib/db/db";
import { aiProviderKeys, aiSettings } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership } from "../_lib";
import { serializeAiConfig } from "./shared";
import type { SerializedAiConfig } from "./shared";
import { eq } from "drizzle-orm";

export async function getAiConfig(organizationId: string): Promise<SerializedAiConfig> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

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

  const keys = await db
    .select({ provider: aiProviderKeys.provider })
    .from(aiProviderKeys)
    .where(eq(aiProviderKeys.organizationId, organizationId));

  return serialize(
    serializeAiConfig(
      settings ?? null,
      keys.map((key) => key.provider),
    ),
  );
}
