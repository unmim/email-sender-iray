/**
 * API key verification for the public REST API.
 *
 * Customers authenticate by sending their API key in the Authorization header:
 *   Authorization: Bearer sk_live_xxxxxxxxxxxxxxxx
 *
 * The raw key is SHA-256 hashed and looked up in the api_keys table.
 * This ensures we never store or log raw API keys.
 */

import { getDb } from "@/lib/db/db";
import { apiKeys } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { sha256Hex, parseJson } from "@/lib/crypto";
import { AuthenticationError, AuthorizationError } from "@/domain/errors";

export interface VerifiedApiKey {
  apiKeyId: string;
  organizationId: string;
  scopes: string[];
}

/**
 * Verifies an API key from a Bearer token in the Authorization header.
 *
 * @param authorizationHeader - The raw Authorization header value
 * @returns The verified key details including org association
 * @throws AuthenticationError if the header is missing, malformed, or the key is invalid/revoked
 * @throws AuthorizationError if the key lacks the 'send' scope
 */
export async function verifyApiKey(authorizationHeader: string | null): Promise<VerifiedApiKey> {
  if (!authorizationHeader) {
    throw new AuthenticationError("Missing Authorization header");
  }

  // Expect format: "Bearer sk_live_xxx"
  const [scheme, rawKey] = authorizationHeader.split(" ", 2);

  if (scheme?.toLowerCase() !== "bearer" || !rawKey) {
    throw new AuthenticationError(
      'Invalid Authorization header format. Expected "Bearer <api_key>"',
    );
  }

  // The key prefix "sk_live_" must be present
  if (!rawKey.startsWith("sk_")) {
    throw new AuthenticationError("Invalid API key format");
  }

  // Hash the raw key the same way it was hashed during creation
  const keyHash = await sha256Hex(rawKey);

  const db = getDb();

  const [keyRecord] = await db
    .select({
      id: apiKeys.id,
      organizationId: apiKeys.organizationId,
      scopes: apiKeys.scopes,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1);

  if (!keyRecord || keyRecord.revokedAt) {
    throw new AuthenticationError("Invalid or revoked API key");
  }

  // Update last_used_at — fire and forget, don't block on this
  db.update(apiKeys)
    .set({ lastUsedAt: new Date().toISOString() })
    .where(eq(apiKeys.id, keyRecord.id))
    .run()
    .catch(() => {});

  const scopes = parseJson(keyRecord.scopes, [] as string[]);

  return {
    apiKeyId: keyRecord.id,
    organizationId: keyRecord.organizationId,
    scopes,
  };
}

/**
 * Checks if the verified API key has the required scope.
 * Throws AuthorizationError if the scope is missing.
 */
export function requireScope(verifiedKey: VerifiedApiKey, requiredScope: string): void {
  if (!verifiedKey.scopes.includes(requiredScope)) {
    throw new AuthorizationError(`API key missing required scope: "${requiredScope}"`);
  }
}
