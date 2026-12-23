"use server";

import { getDb } from "@/lib/db/db";
import { webhookEndpoints } from "@/lib/db/schema";
import { ActionError, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { randomHex } from "@/lib/crypto";
import { encryptEndpointSecret } from "@/lib/webhooks/endpoint-secrets";
import { WEBHOOK_SECRET_GRACE_HOURS } from "@/lib/webhooks/secret-rotation";

interface RotateWebhookEndpointSecretInput {
  id: string;
  organizationId: string;
}

export interface RotatedWebhookSecret {
  id: string;
  secret: string;
  previousSecretExpiresAt: string;
}

export async function rotateWebhookEndpointSecret({
  id,
  organizationId,
}: RotateWebhookEndpointSecretInput): Promise<RotatedWebhookSecret> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can rotate webhook secrets", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select()
    .from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new ActionError("Webhook endpoint not found", "NOT_FOUND", 404);
  }

  const plainSecret = randomHex(32);
  let storedSecret: string;
  try {
    storedSecret = await encryptEndpointSecret(plainSecret);
  } catch (error) {
    throw new ActionError(
      "Failed to encrypt signing secret: " +
        (error instanceof Error ? error.message : "Unknown error"),
      "INTERNAL_ERROR",
      500,
    );
  }

  const previousSecretExpiresAt = new Date(
    Date.now() + WEBHOOK_SECRET_GRACE_HOURS * 60 * 60 * 1000,
  ).toISOString();

  const [result] = await db
    .update(webhookEndpoints)
    .set({
      secret: storedSecret,
      previousSecret: existing.secret,
      previousSecretExpiresAt,
    })
    .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Webhook endpoint not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "webhook_endpoint.secret_rotated",
    targetType: "webhook_endpoint",
    targetId: id,
    metadata: { previousSecretExpiresAt },
  });

  return { id: result.id, secret: plainSecret, previousSecretExpiresAt };
}
