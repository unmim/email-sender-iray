import { and, eq } from "drizzle-orm";
import { webhookEndpoints } from "../db/schema";
import type { D1Db } from "../db/d1-client";
import { parseJson } from "../crypto";
import { isDevelopmentMode } from "../runtime-mode";
import {
  classifyDelivery,
  deliverWebhook,
  matchesSubscription,
  type DispatchEndpoint,
} from "./dispatch";
import { recordWebhookDelivery, type WebhookDeliveryReason } from "./delivery-log";
import { readEndpointSecret } from "./endpoint-secrets";
import {
  parseDeliveryMessage,
  parseFanoutMessage,
  type DeliveryMessageBody,
} from "./queue-messages";
import { validateEndpointUrlWithDns } from "./validate-endpoint-url";

export interface QueueProducer {
  send(message: unknown): Promise<void>;
}

export class DiscardMessageError extends Error {}

export class RetryDeliveryLater extends Error {
  readonly delaySeconds: number;

  constructor(message: string, delaySeconds: number) {
    super(message);
    this.delaySeconds = delaySeconds;
  }
}

const DELIVERY_RETRY_DELAY_SECONDS = [300, 1800, 7200, 18000, 43200];

export const MAX_DELIVERY_ATTEMPTS = DELIVERY_RETRY_DELAY_SECONDS.length + 1;

export function nextDeliveryDelaySeconds(attempts: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null) {
    return Math.max(1, Math.ceil(retryAfterMs / 1000));
  }
  const index = Math.min(Math.max(attempts - 1, 0), DELIVERY_RETRY_DELAY_SECONDS.length - 1);
  return DELIVERY_RETRY_DELAY_SECONDS[index] ?? 300;
}

interface DeliveryLogContext {
  organizationId: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  attempt: number;
}

export async function loadActiveEndpoints(
  db: D1Db,
  organizationId: string,
): Promise<DispatchEndpoint[]> {
  const rows = await db
    .select({
      id: webhookEndpoints.id,
      url: webhookEndpoints.url,
      secret: webhookEndpoints.secret,
      previousSecret: webhookEndpoints.previousSecret,
      previousSecretExpiresAt: webhookEndpoints.previousSecretExpiresAt,
      subscribedEvents: webhookEndpoints.subscribedEvents,
    })
    .from(webhookEndpoints)
    .where(
      and(eq(webhookEndpoints.organizationId, organizationId), eq(webhookEndpoints.isActive, true)),
    );
  return rows.map((row) => ({
    id: row.id,
    url: row.url,
    secret: row.secret,
    previousSecret: row.previousSecret,
    previousSecretExpiresAt: row.previousSecretExpiresAt,
    subscribedEvents: parseJson(row.subscribedEvents, [] as string[]),
  }));
}

async function disableEndpoint(
  db: D1Db,
  endpointId: string,
  organizationId: string,
): Promise<void> {
  await db
    .update(webhookEndpoints)
    .set({ isActive: false })
    .where(
      and(eq(webhookEndpoints.id, endpointId), eq(webhookEndpoints.organizationId, organizationId)),
    );
}

async function endpointIsDeliverable(
  db: D1Db,
  endpointId: string,
  organizationId: string,
): Promise<boolean | null> {
  const [row] = await db
    .select({ isActive: webhookEndpoints.isActive })
    .from(webhookEndpoints)
    .where(
      and(eq(webhookEndpoints.id, endpointId), eq(webhookEndpoints.organizationId, organizationId)),
    )
    .limit(1);
  if (!row) return null;
  return row.isActive;
}

async function readSigningSecrets(
  endpoint: DispatchEndpoint,
  nowIso: string,
): Promise<{ secret: string; previousSecret?: string }> {
  const secret = await readEndpointSecret(endpoint.secret);
  const previousSecret = endpoint.previousSecret;
  const previousSecretExpiresAt = endpoint.previousSecretExpiresAt;
  if (!previousSecret || !previousSecretExpiresAt || previousSecretExpiresAt <= nowIso) {
    return { secret };
  }
  return { secret, previousSecret: await readEndpointSecret(previousSecret) };
}

async function recordAttempt(
  db: D1Db,
  context: DeliveryLogContext,
  outcome: "delivered" | "retried" | "disabled" | "skipped",
  statusCode: number | null,
  error: WebhookDeliveryReason | null,
): Promise<void> {
  await recordWebhookDelivery(db, { ...context, outcome, statusCode, error });
}

async function skipDelivery(
  db: D1Db,
  context: DeliveryLogContext,
  reason: WebhookDeliveryReason,
  message: string,
): Promise<"skipped"> {
  await recordAttempt(db, context, "skipped", null, reason);
  console.warn(`[webhooks] ${message}`);
  return "skipped";
}

export async function handleFanoutMessage(
  db: D1Db,
  deliveryQueue: QueueProducer,
  body: unknown,
): Promise<number> {
  const message = parseFanoutMessage(body);
  if (!message) {
    throw new DiscardMessageError("Invalid fan-out message body");
  }

  const endpoints = await loadActiveEndpoints(db, message.payload.data.organizationId);

  let enqueued = 0;
  for (const endpoint of endpoints) {
    if (!matchesSubscription(endpoint.subscribedEvents, message.payload.type)) {
      continue;
    }
    await deliveryQueue.send({
      endpoint,
      payload: message.payload,
    } satisfies DeliveryMessageBody);
    enqueued += 1;
  }
  return enqueued;
}

export type DeliveryOutcome = "delivered" | "disabled" | "skipped";

export async function handleDeliveryMessage(
  db: D1Db,
  body: unknown,
  attempts: number,
): Promise<DeliveryOutcome> {
  const message = parseDeliveryMessage(body);
  if (!message) {
    throw new DiscardMessageError("Invalid delivery message body");
  }

  const { endpoint, payload } = message;
  const context: DeliveryLogContext = {
    organizationId: payload.data.organizationId,
    endpointId: endpoint.id,
    eventId: payload.id,
    eventType: payload.type,
    attempt: attempts,
  };

  if (!matchesSubscription(endpoint.subscribedEvents, payload.type)) {
    return skipDelivery(
      db,
      context,
      "subscription_mismatch",
      `Skipping endpoint ${endpoint.id}: subscription no longer matches`,
    );
  }

  const deliverable = await endpointIsDeliverable(db, endpoint.id, context.organizationId);
  if (deliverable === null) {
    return skipDelivery(
      db,
      context,
      "endpoint_deleted",
      `Skipping endpoint ${endpoint.id}: endpoint was deleted`,
    );
  }
  if (!deliverable) {
    return skipDelivery(
      db,
      context,
      "endpoint_inactive",
      `Skipping endpoint ${endpoint.id}: endpoint was deactivated`,
    );
  }

  const validation = await validateEndpointUrlWithDns(endpoint.url, {
    allowLocalhost: isDevelopmentMode(),
  });
  if (!validation.ok) {
    if (validation.transient) {
      await recordAttempt(db, context, "retried", null, "unresolvable_url");
      throw new RetryDeliveryLater(
        `Endpoint ${endpoint.id} host could not be resolved`,
        nextDeliveryDelaySeconds(attempts, null),
      );
    }
    return skipDelivery(
      db,
      context,
      "invalid_url",
      `Skipping endpoint ${endpoint.id}: url ${validation.reason}`,
    );
  }

  const nowIso = new Date().toISOString();
  let credentials: { secret: string; previousSecret?: string };
  try {
    credentials = await readSigningSecrets(endpoint, nowIso);
  } catch {
    await recordAttempt(db, context, "retried", null, "secret_unreadable");
    throw new RetryDeliveryLater(
      `Endpoint ${endpoint.id} secret unreadable`,
      nextDeliveryDelaySeconds(attempts, null),
    );
  }

  let status: number;
  let retryAfter: string | null;
  try {
    const outcome = await deliverWebhook({
      url: endpoint.url,
      secret: credentials.secret,
      previousSecret: credentials.previousSecret,
      payload,
    });
    status = outcome.status;
    retryAfter = outcome.retryAfter;
  } catch {
    await recordAttempt(db, context, "retried", null, "network_error");
    throw new RetryDeliveryLater(
      `Delivery to endpoint ${endpoint.id} failed with a network error`,
      nextDeliveryDelaySeconds(attempts, null),
    );
  }

  const disposition = classifyDelivery(status, retryAfter);
  if (disposition.kind === "delivered") {
    await recordAttempt(db, context, "delivered", status, null);
    return "delivered";
  }
  if (disposition.kind === "disabled") {
    await disableEndpoint(db, endpoint.id, context.organizationId);
    await recordAttempt(db, context, "disabled", status, null);
    return "disabled";
  }
  await recordAttempt(db, context, "retried", status, null);
  throw new RetryDeliveryLater(
    `Delivery to endpoint ${endpoint.id} failed with status ${status}`,
    nextDeliveryDelaySeconds(attempts, disposition.retryAfterMs),
  );
}
