import { webhookDeliveries } from "../db/schema";
import type { WebhookDeliveryOutcome } from "../db/schema";
import type { D1Db } from "../db/d1-client";
import { logError } from "../logging";

export type WebhookDeliveryReason =
  | "endpoint_deleted"
  | "endpoint_inactive"
  | "subscription_mismatch"
  | "invalid_url"
  | "unresolvable_url"
  | "secret_unreadable"
  | "network_error";

export interface WebhookDeliveryAttempt {
  organizationId: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  attempt: number;
  outcome: WebhookDeliveryOutcome;
  statusCode?: number | null;
  error?: WebhookDeliveryReason | null;
}

export async function recordWebhookDelivery(
  db: D1Db,
  attempt: WebhookDeliveryAttempt,
): Promise<void> {
  try {
    await db
      .insert(webhookDeliveries)
      .values({
        organizationId: attempt.organizationId,
        endpointId: attempt.endpointId,
        eventId: attempt.eventId,
        eventType: attempt.eventType,
        attempt: attempt.attempt,
        outcome: attempt.outcome,
        statusCode: attempt.statusCode ?? null,
        error: attempt.error ?? null,
      })
      .onConflictDoNothing();
  } catch (error) {
    logError("webhooks.delivery_log_failed", error, {
      endpointId: attempt.endpointId,
      eventId: attempt.eventId,
    });
  }
}
