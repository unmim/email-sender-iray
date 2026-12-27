"use server";

import { getDb } from "@/lib/db/db";
import { webhookEndpoints } from "@/lib/db/schema";
import { ActionError, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { randomHex } from "@/lib/crypto";
import { encryptEndpointSecret } from "@/lib/webhooks/endpoint-secrets";
import { validateEndpointUrlWithDns } from "@/lib/webhooks/validate-endpoint-url";
import { findUnknownEventTypes } from "@/lib/webhooks/event-types";
import { isDevelopmentMode } from "@/lib/runtime-mode";
import { serializeWebhookEndpoint, type SerializedWebhookEndpoint } from "./serialize";

interface CreateWebhookEndpointInput {
  organizationId: string;
  url: string;
  subscribedEvents?: string[];
}

export async function createWebhookEndpoint({
  organizationId,
  url,
  subscribedEvents = [],
}: CreateWebhookEndpointInput): Promise<SerializedWebhookEndpoint> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!url || typeof url !== "string") {
    throw new ActionError("url is required", "VALIDATION_ERROR", 400);
  }

  const validation = await validateEndpointUrlWithDns(url.trim(), {
    allowLocalhost: isDevelopmentMode(),
  });
  if (!validation.ok) {
    throw new ActionError(`url ${validation.reason}`, "VALIDATION_ERROR", 400);
  }

  const cleanedEvents = subscribedEvents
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

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can create webhook endpoints", "FORBIDDEN", 403);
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

  const [result] = await db
    .insert(webhookEndpoints)
    .values({
      organizationId,
      url: url.trim(),
      secret: storedSecret,
      subscribedEvents: JSON.stringify(cleanedEvents),
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create webhook endpoint", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "webhook_endpoint.created",
    targetType: "webhook_endpoint",
    targetId: result.id,
  });

  return serializeWebhookEndpoint(result, plainSecret);
}
