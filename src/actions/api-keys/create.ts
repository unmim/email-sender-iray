"use server";

import { getDb } from "@/lib/db/db";
import { apiKeys } from "@/lib/db/schema";
import type { ApiKey } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  parseJson,
  verifyOrgMembership,
  isOrgAdmin,
  recordAudit,
} from "../_lib";
import { randomHex, sha256Hex } from "@/lib/crypto";
import { normalizeApiKeyScopes, unknownScopeMessage } from "./scopes";

async function generateApiKey(): Promise<{ key: string; keyPrefix: string; keyHash: string }> {
  const key = `sk_live_${randomHex(24)}`;
  const keyPrefix = key.slice(0, 15);
  const keyHash = await sha256Hex(key);
  return { key, keyPrefix, keyHash };
}

interface CreateApiKeyInput {
  organizationId: string;
  name: string;
  scopes?: string[];
}

export async function createApiKey({
  organizationId,
  name,
  scopes,
}: CreateApiKeyInput): Promise<Omit<ApiKey, "scopes"> & { scopes: string[]; key: string }> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    throw new ActionError("name is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can create API keys", "FORBIDDEN", 403);
  }

  const trimmedName = name.trim();
  const { key, keyPrefix, keyHash } = await generateApiKey();

  const { scopes: keyScopes, unknownScopes } = normalizeApiKeyScopes(scopes);
  if (unknownScopes.length > 0) {
    throw new ActionError(unknownScopeMessage(unknownScopes), "VALIDATION_ERROR", 400);
  }

  const [result] = await db
    .insert(apiKeys)
    .values({
      organizationId,
      name: trimmedName,
      keyPrefix,
      keyHash,
      scopes: JSON.stringify(keyScopes),
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create API key", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "api_key.created",
    targetType: "api_key",
    targetId: result.id,
    metadata: { name: trimmedName, keyPrefix },
  });

  return serialize({ ...result, scopes: parseJson(result.scopes, [] as string[]), key });
}
