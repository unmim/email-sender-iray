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

interface RevokeApiKeyInput {
  id: string;
  organizationId: string;
}

export async function revokeApiKey({
  id,
  organizationId,
}: RevokeApiKeyInput): Promise<Omit<ApiKey, "scopes"> & { scopes: string[] }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);

  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can revoke API keys", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select({ id: apiKeys.id, revokedAt: apiKeys.revokedAt })
    .from(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new ActionError("API key not found", "NOT_FOUND", 404);
  }
  if (existing.revokedAt) {
    throw new ActionError("API key is already revoked", "CONFLICT", 409);
  }

  const [result] = await db
    .update(apiKeys)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Failed to revoke API key", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "api_key.revoked",
    targetType: "api_key",
    targetId: id,
    metadata: { name: result.name },
  });

  return serialize({
    ...result,
    scopes: parseJson(result.scopes, [] as string[]),
  });
}
