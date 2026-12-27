"use server";

import { getDb } from "@/lib/db/db";
import { emailProviders, providerHealth } from "@/lib/db/schema";
import type { EmailProvider } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import type { ProviderHealth } from "@/lib/db/schema";
import { encryptCredentials } from "@/lib/provider-credentials";
import { assertProviderCap } from "@/lib/plan-limits";
import { validateProviderLimits } from "@/lib/provider-limits";
import { validateCostOverrideMicros } from "@/lib/provider-cost";
import { toPublicEmailProvider, type PublicEmailProvider } from "./provider-view";
import { logError } from "@/lib/logging";

interface CreateEmailProviderInput {
  organizationId: string;
  providerId: string;
  displayName: string;
  credentials: Record<string, string>;
  webhookSecret?: string;
  isEnabled?: boolean;
  priority?: number;
  costOverrideMicros?: string | null;
  dailyLimit?: number | null;
  monthlyLimit?: number | null;
}

export async function createEmailProvider({
  organizationId,
  providerId,
  displayName,
  credentials,
  webhookSecret,
  isEnabled = true,
  priority = 100,
  costOverrideMicros,
  dailyLimit,
  monthlyLimit,
}: CreateEmailProviderInput): Promise<PublicEmailProvider> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!providerId) {
    throw new ActionError("providerId is required", "VALIDATION_ERROR", 400);
  }
  if (!displayName) {
    throw new ActionError("displayName is required", "VALIDATION_ERROR", 400);
  }
  if (!credentials || typeof credentials !== "object") {
    throw new ActionError("credentials are required", "VALIDATION_ERROR", 400);
  }

  const limits = validateProviderLimits({ dailyLimit, monthlyLimit });
  if (!limits.ok) {
    throw new ActionError(limits.message, "VALIDATION_ERROR", 400);
  }

  const costOverride = validateCostOverrideMicros(costOverrideMicros);
  if (!costOverride.ok) {
    throw new ActionError(costOverride.message, "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can add email providers", "FORBIDDEN", 403);
  }

  await assertProviderCap(organizationId);

  // Encrypt credentials server-side
  let encryptedCredentials: string;
  try {
    encryptedCredentials = await encryptCredentials(credentials);
  } catch (error) {
    throw new ActionError(
      "Failed to encrypt credentials: " +
        (error instanceof Error ? error.message : "Unknown error"),
      "INTERNAL_ERROR",
      500,
    );
  }

  // Encrypt webhook secret if provided
  let encryptedWebhookSecret: string | null = null;
  if (webhookSecret) {
    try {
      encryptedWebhookSecret = await encryptCredentials({ secret: webhookSecret });
    } catch (error) {
      throw new ActionError(
        "Failed to encrypt webhook secret: " +
          (error instanceof Error ? error.message : "Unknown error"),
        "INTERNAL_ERROR",
        500,
      );
    }
  }

  // Pre-generate IDs so both INSERTs run atomically in one D1 batch.
  // D1 does not support SQL BEGIN/COMMIT; `db.batch()` is atomic.
  const now = new Date().toISOString();
  const providerId_ = crypto.randomUUID();
  const healthId = crypto.randomUUID();

  const epRow: EmailProvider = {
    id: providerId_,
    organizationId,
    providerId,
    displayName,
    encryptedCredentials,
    encryptedWebhookSecret,
    encryptionKeyVersion: 1,
    isEnabled,
    priority,
    // Legacy column, kept for schema compatibility only — the live override
    // is `cost_override_micros` and the old column is never read.
    costPerEmailMicros: "0",
    costOverrideMicros: costOverride.value,
    dailyLimit: limits.dailyLimit,
    monthlyLimit: limits.monthlyLimit,
    createdAt: now,
    updatedAt: now,
  };

  const healthRow: ProviderHealth = {
    id: healthId,
    emailProviderId: providerId_,
    status: "healthy",
    consecutiveFailures: 0,
    lastFailureAt: null,
    lastSuccessAt: null,
    circuitOpenUntil: null,
    updatedAt: now,
  };

  try {
    await db.batch([
      db.insert(emailProviders).values(epRow),
      db.insert(providerHealth).values(healthRow),
    ]);
  } catch (error: unknown) {
    logError("email-providers.create.persist_failed", error, { providerId });
    throw new ActionError(
      "Failed to save the email provider connection. Please try again.",
      "INTERNAL_ERROR",
      500,
    );
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "provider.connected",
    targetType: "email_provider",
    targetId: providerId_,
    metadata: { providerId, displayName },
  });

  return serialize(toPublicEmailProvider(epRow));
}
