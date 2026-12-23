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
import { eq, and } from "drizzle-orm";
import { normalizeApiKeyScopes, unknownScopeMessage } from "./scopes";

interface UpdateApiKeyInput {
  id: string;
  organizationId: string;
  data: {
    name?: string;
    scopes?: string[];
  };
}

export async function updateApiKey({
  id,
  organizationId,
  data,
}: UpdateApiKeyInput): Promise<Omit<ApiKey, "scopes"> & { scopes: string[] }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update API keys", "FORBIDDEN", 403);
  }

  const updates: Record<string, unknown> = {};
  if (data.name !== undefined) updates.name = data.name;
  if (data.scopes !== undefined) {
    const { scopes, unknownScopes } = normalizeApiKeyScopes(data.scopes);
    if (unknownScopes.length > 0) {
      throw new ActionError(unknownScopeMessage(unknownScopes), "VALIDATION_ERROR", 400);
    }
    updates.scopes = JSON.stringify(scopes);
  }

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const changedFields = Object.keys(updates);

  const [result] = await db
    .update(apiKeys)
    .set(updates)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("API key not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "api_key.updated",
    targetType: "api_key",
    targetId: id,
    metadata: { fields: changedFields },
  });

  return serialize({
    ...result,
    scopes: parseJson(result.scopes, [] as string[]),
  });
}
