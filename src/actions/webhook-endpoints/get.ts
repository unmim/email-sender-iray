"use server";

import { getDb } from "@/lib/db/db";
import { webhookEndpoints } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, desc } from "drizzle-orm";
import { serializeWebhookEndpoint, type SerializedWebhookEndpoint } from "./serialize";

interface GetWebhookEndpointInput {
  id?: string;
  organizationId?: string;
}

export async function getWebhookEndpoint({
  id,
  organizationId,
}: GetWebhookEndpointInput): Promise<SerializedWebhookEndpoint | SerializedWebhookEndpoint[]> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Webhook endpoint not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Webhook endpoint");

    return serialize(serializeWebhookEndpoint(result));
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.organizationId, organizationId))
    .orderBy(desc(webhookEndpoints.createdAt));

  return serialize(results.map((row) => serializeWebhookEndpoint(row)));
}
