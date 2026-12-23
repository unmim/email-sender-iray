"use server";

import { getDb } from "@/lib/db/db";
import { webhookDeliveries } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership } from "../_lib";
import { and, desc, eq, gte, type SQL } from "drizzle-orm";
import { retentionCutoffForOrg } from "@/lib/billing/retention-purge";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export interface WebhookDeliveryView {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  attempt: number;
  outcome: string;
  statusCode: number | null;
  error: string | null;
  createdAt: string;
}

interface GetWebhookDeliveriesInput {
  organizationId: string;
  endpointId?: string;
  limit?: number;
}

export async function getWebhookDeliveries({
  organizationId,
  endpointId,
  limit = DEFAULT_LIMIT,
}: GetWebhookDeliveriesInput): Promise<WebhookDeliveryView[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const cutoff = await retentionCutoffForOrg(db, organizationId);
  const conditions: SQL[] = [eq(webhookDeliveries.organizationId, organizationId)];
  if (endpointId) conditions.push(eq(webhookDeliveries.endpointId, endpointId));
  if (cutoff) conditions.push(gte(webhookDeliveries.createdAt, cutoff));

  const boundedLimit = Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT);
  const rows = await db
    .select({
      id: webhookDeliveries.id,
      endpointId: webhookDeliveries.endpointId,
      eventId: webhookDeliveries.eventId,
      eventType: webhookDeliveries.eventType,
      attempt: webhookDeliveries.attempt,
      outcome: webhookDeliveries.outcome,
      statusCode: webhookDeliveries.statusCode,
      error: webhookDeliveries.error,
      createdAt: webhookDeliveries.createdAt,
    })
    .from(webhookDeliveries)
    .where(and(...conditions))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(boundedLimit);

  return serialize(rows);
}
