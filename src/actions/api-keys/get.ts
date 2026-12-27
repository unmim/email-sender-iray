"use server";

import { getDb } from "@/lib/db/db";
import { apiKeys } from "@/lib/db/schema";
import type { ApiKey } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  parseJson,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq } from "drizzle-orm";

interface GetApiKeyInput {
  id?: string;
  organizationId?: string;
}

type PublicApiKey = Omit<ApiKey, "keyHash" | "scopes"> & { scopes: string[] };

export async function getApiKey({
  id,
  organizationId,
}: GetApiKeyInput): Promise<PublicApiKey | PublicApiKey[]> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select({
        id: apiKeys.id,
        organizationId: apiKeys.organizationId,
        name: apiKeys.name,
        environment: apiKeys.environment,
        keyPrefix: apiKeys.keyPrefix,
        scopes: apiKeys.scopes,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("API key not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "API key");

    return serialize({
      ...result,
      scopes: parseJson(result.scopes, [] as string[]),
    });
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select({
      id: apiKeys.id,
      organizationId: apiKeys.organizationId,
      name: apiKeys.name,
      environment: apiKeys.environment,
      keyPrefix: apiKeys.keyPrefix,
      scopes: apiKeys.scopes,
      lastUsedAt: apiKeys.lastUsedAt,
      revokedAt: apiKeys.revokedAt,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.organizationId, organizationId));

  return serialize(
    results.map((r) => ({
      ...r,
      scopes: parseJson(r.scopes, [] as string[]),
    })),
  );
}
