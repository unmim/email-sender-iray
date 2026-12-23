import { env } from "cloudflare:workers";
import { sha256Hex } from "@/lib/crypto";
import type { OutboundEventInput, OutboundWebhookEvent } from "./dispatch";
import { PROVIDER_DOWN_EVENT_TYPE } from "./event-types";
import type { QueueProducer } from "./queue-consumer";
import { logError } from "../logging";

export interface ProviderDownInput {
  organizationId: string;
  providerId: string;
  providerSlug: string;
  status: string;
  consecutiveFailures: number;
  circuitOpenUntil: string | null;
  occurredAt: string;
}

export async function buildProviderDownPayload(
  input: ProviderDownInput,
): Promise<OutboundWebhookEvent> {
  const id = await sha256Hex(
    [input.organizationId, input.providerId, "down", input.circuitOpenUntil ?? ""].join("."),
  );
  return {
    id,
    type: PROVIDER_DOWN_EVENT_TYPE,
    createdAt: input.occurredAt,
    data: {
      organizationId: input.organizationId,
      providerId: input.providerId,
      providerSlug: input.providerSlug,
      status: input.status,
      consecutiveFailures: input.consecutiveFailures,
      circuitOpenUntil: input.circuitOpenUntil,
    },
  };
}

export async function buildOutboundPayload(
  input: OutboundEventInput,
): Promise<OutboundWebhookEvent> {
  const id = await sha256Hex(
    [
      input.provider,
      input.sendAttemptId,
      input.providerMessageId,
      input.eventType,
      input.occurredAt,
      // The recipient is part of the identity: a provider that delivers one
      // record per recipient sends the same attempt, type and timestamp for
      // every recipient of the message, and each of them is its own event.
      input.recipient ?? "",
    ].join("."),
  );
  return {
    id,
    type: input.eventType,
    createdAt: input.occurredAt,
    data: {
      organizationId: input.organizationId,
      emailMessageId: input.emailMessageId,
      sendAttemptId: input.sendAttemptId,
      provider: input.provider,
      providerMessageId: input.providerMessageId,
      recipient: input.recipient ?? "",
    },
  };
}

export async function publishEmailEvent(payload: OutboundWebhookEvent): Promise<boolean> {
  try {
    const producer = (env as unknown as { WEBHOOK_EVENTS?: QueueProducer }).WEBHOOK_EVENTS;
    if (!producer) {
      logError("webhooks.queue_binding_missing", new Error("WEBHOOK_EVENTS is not configured"));
      return false;
    }
    await producer.send({ payload });
    return true;
  } catch (error) {
    logError("webhooks.enqueue_failed", error);
    return false;
  }
}
