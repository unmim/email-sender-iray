"use server";

import { getDb } from "@/lib/db/db";
import { webhookEndpoints } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";

interface DeleteWebhookEndpointInput {
  id: string;
  organizationId: string;
}

export async function deleteWebhookEndpoint({
  id,
  organizationId,
}: DeleteWebhookEndpointInput): Promise<{ id: string }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can delete webhook endpoints", "FORBIDDEN", 403);
  }

  const [result] = await db
    .delete(webhookEndpoints)
    .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Webhook endpoint not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "webhook_endpoint.deleted",
    targetType: "webhook_endpoint",
    targetId: id,
  });

  return serialize({ id: result.id });
}
