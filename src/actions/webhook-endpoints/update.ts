"use server";

import { getDb } from "@/lib/db/db";
import { webhookEndpoints } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { validateEndpointUrlWithDns } from "@/lib/webhooks/validate-endpoint-url";
import { findUnknownEventTypes } from "@/lib/webhooks/event-types";
import { isDevelopmentMode } from "@/lib/runtime-mode";
import { serializeWebhookEndpoint, type SerializedWebhookEndpoint } from "./serialize";

interface UpdateWebhookEndpointInput {
  id: string;
  organizationId: string;
  data: {
    url?: string;
    subscribedEvents?: string[];
    isActive?: boolean;
  };
}

export async function updateWebhookEndpoint({
  id,
  organizationId,
  data,
}: UpdateWebhookEndpointInput): Promise<SerializedWebhookEndpoint> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update webhook endpoints", "FORBIDDEN", 403);
  }

  const updates: Record<string, unknown> = {};
  if (data.url !== undefined) {
    const validation = await validateEndpointUrlWithDns(data.url.trim(), {
      allowLocalhost: isDevelopmentMode(),
    });
    if (!validation.ok) {
      throw new ActionError(`url ${validation.reason}`, "VALIDATION_ERROR", 400);
    }
    updates.url = data.url.trim();
  }
  if (data.subscribedEvents !== undefined) {
    const cleanedEvents = data.subscribedEvents
      .map((event) => event.trim())
      .filter((event) => event.length > 0);
    const unknownEvents = findUnknownEventTypes(cleanedEvents);
    if (unknownEvents.length > 0) {
      throw new ActionError(
        `Unknown event types: ${unknownEvents.join(", ")}`,
        "VALIDATION_ERROR",
        400,
      );
    }
    updates.subscribedEvents = JSON.stringify(cleanedEvents);
  }
  if (data.isActive !== undefined) updates.isActive = data.isActive;

  if (Object.keys(updates).length === 0) {
    throw new ActionError("No valid fields to update", "VALIDATION_ERROR", 400);
  }

  const changedFields = Object.keys(updates);

  const [result] = await db
    .update(webhookEndpoints)
    .set(updates)
    .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Webhook endpoint not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "webhook_endpoint.updated",
    targetType: "webhook_endpoint",
    targetId: id,
    metadata: { fields: changedFields },
  });

  return serialize(serializeWebhookEndpoint(result));
}
