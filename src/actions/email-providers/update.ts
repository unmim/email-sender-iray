"use server";

import { getDb } from "@/lib/db/db";
import { emailProviders } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { encryptCredentials } from "@/lib/provider-credentials";
import { validateProviderLimits } from "@/lib/provider-limits";
import { validateCostOverrideMicros } from "@/lib/provider-cost";
import type { D1Db } from "@/lib/db/d1-client";
import { toPublicEmailProvider, type PublicEmailProvider } from "./provider-view";

interface UpdateEmailProviderInput {
  id: string;
  organizationId: string;
  data: {
    displayName?: string;
    credentials?: Record<string, string>;
    webhookSecret?: string | null;
    encryptionKeyVersion?: number;
    isEnabled?: boolean;
    priority?: number;
    costOverrideMicros?: string | null;
    dailyLimit?: number | null;
    monthlyLimit?: number | null;
  };
}

export async function updateEmailProvider({
  id,
  organizationId,
  data,
}: UpdateEmailProviderInput): Promise<PublicEmailProvider> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update email providers", "FORBIDDEN", 403);
  }

  const updates: Record<string, unknown> = {};
  if (data.displayName !== undefined) updates.displayName = data.displayName;

  // Encrypt credentials server-side if provided
  if (data.credentials !== undefined) {
    try {
      updates.encryptedCredentials = await encryptCredentials(data.credentials);
    } catch (error) {
      throw new ActionError(
        "Failed to encrypt credentials: " +
          (error instanceof Error ? error.message : "Unknown error"),
        "INTERNAL_ERROR",
        500,
      );
    }
  }

  if (data.webhookSecret !== undefined) {
    if (data.webhookSecret === null || data.webhookSecret === "") {
      updates.encryptedWebhookSecret = null;
    } else {
      try {
        updates.encryptedWebhookSecret = await encryptCredentials({
          secret: data.webhookSecret,
        });
      } catch (error) {
        throw new ActionError(
          "Failed to encrypt webhook secret: " +
            (error instanceof Error ? error.message : "Unknown error"),
          "INTERNAL_ERROR",
          500,
        );
      }
    }
  }
  if (data.encryptionKeyVersion !== undefined)
    updates.encryptionKeyVersion = data.encryptionKeyVersion;
  if (data.isEnabled !== undefined) updates.isEnabled = data.isEnabled;
  if (data.priority !== undefined) updates.priority = data.priority;
  if (data.costOverrideMicros !== undefined) {
    const costOverride = validateCostOverrideMicros(data.costOverrideMicros);
    if (!costOverride.ok) {
      throw new ActionError(costOverride.message, "VALIDATION_ERROR", 400);
    }
    updates.costOverrideMicros = costOverride.value;
  }
  Object.assign(updates, await resolveLimitUpdates(db, id, organizationId, data));

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const changedFields = Object.keys(updates);
  updates.updatedAt = new Date().toISOString();

  const [result] = await db
    .update(emailProviders)
    .set(updates)
    .where(and(eq(emailProviders.id, id), eq(emailProviders.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "provider.updated",
    targetType: "email_provider",
    targetId: id,
    metadata: { fields: changedFields },
  });

  return serialize(toPublicEmailProvider(result));
}

/**
 * Validates a partial limit change against the connection's stored values, so
 * a single-sided update (only `dailyLimit`) is still checked against the
 * existing counterpart. `null` is an explicit "unlimited" and must not be
 * confused with "not provided".
 */
async function resolveLimitUpdates(
  db: D1Db,
  id: string,
  organizationId: string,
  data: UpdateEmailProviderInput["data"],
): Promise<{ dailyLimit?: number | null; monthlyLimit?: number | null }> {
  if (data.dailyLimit === undefined && data.monthlyLimit === undefined) {
    return {};
  }

  const [existing] = await db
    .select({
      dailyLimit: emailProviders.dailyLimit,
      monthlyLimit: emailProviders.monthlyLimit,
    })
    .from(emailProviders)
    .where(and(eq(emailProviders.id, id), eq(emailProviders.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new ActionError("Email provider not found", "NOT_FOUND", 404);
  }

  const limits = validateProviderLimits({
    dailyLimit: data.dailyLimit === undefined ? existing.dailyLimit : data.dailyLimit,
    monthlyLimit: data.monthlyLimit === undefined ? existing.monthlyLimit : data.monthlyLimit,
  });
  if (!limits.ok) {
    throw new ActionError(limits.message, "VALIDATION_ERROR", 400);
  }

  const updates: { dailyLimit?: number | null; monthlyLimit?: number | null } = {};
  if (data.dailyLimit !== undefined) updates.dailyLimit = limits.dailyLimit;
  if (data.monthlyLimit !== undefined) updates.monthlyLimit = limits.monthlyLimit;
  return updates;
}
