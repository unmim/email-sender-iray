import type { DispatchEndpoint, OutboundWebhookEvent } from "./dispatch";

export interface FanoutMessageBody {
  payload: OutboundWebhookEvent;
}

export interface DeliveryMessageBody {
  endpoint: DispatchEndpoint;
  payload: OutboundWebhookEvent;
}

function parseOutboundEvent(value: unknown): OutboundWebhookEvent | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Partial<OutboundWebhookEvent>;
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.type !== "string" ||
    typeof candidate.createdAt !== "string" ||
    typeof candidate.data !== "object" ||
    candidate.data === null ||
    typeof candidate.data.organizationId !== "string"
  ) {
    return null;
  }
  return candidate as OutboundWebhookEvent;
}

function parseNullableString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value;
  return typeof value === "string" ? value : undefined;
}

export function parseFanoutMessage(value: unknown): FanoutMessageBody | null {
  if (typeof value !== "object" || value === null) return null;
  const payload = parseOutboundEvent((value as Partial<FanoutMessageBody>).payload);
  return payload ? { payload } : null;
}

export function parseDeliveryMessage(value: unknown): DeliveryMessageBody | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Partial<DeliveryMessageBody>;
  const endpoint = candidate.endpoint;
  const payload = parseOutboundEvent(candidate.payload);
  if (
    typeof endpoint !== "object" ||
    endpoint === null ||
    typeof endpoint.id !== "string" ||
    typeof endpoint.url !== "string" ||
    typeof endpoint.secret !== "string" ||
    !Array.isArray(endpoint.subscribedEvents) ||
    !payload
  ) {
    return null;
  }
  const previousSecret = parseNullableString(endpoint.previousSecret);
  const previousSecretExpiresAt = parseNullableString(endpoint.previousSecretExpiresAt);
  if (previousSecret === undefined || previousSecretExpiresAt === undefined) return null;
  return {
    endpoint: {
      id: endpoint.id,
      url: endpoint.url,
      secret: endpoint.secret,
      subscribedEvents: endpoint.subscribedEvents,
      previousSecret,
      previousSecretExpiresAt,
    },
    payload,
  };
}
