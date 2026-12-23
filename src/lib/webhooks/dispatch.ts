import { signStandardWebhooks } from "./standard-webhooks";

const DELIVERY_TIMEOUT_MS = 15_000;
const MAX_RETRY_AFTER_MS = 4 * 60 * 60 * 1000;

export interface OutboundEventInput {
  eventType: string;
  occurredAt: string;
  organizationId: string;
  emailMessageId: string;
  sendAttemptId: string;
  provider: string;
  providerMessageId: string;
  recipient?: string;
}

export interface OutboundWebhookEvent {
  id: string;
  type: string;
  createdAt: string;
  data: {
    organizationId: string;
    emailMessageId?: string;
    sendAttemptId?: string;
    provider?: string;
    providerMessageId?: string;
    recipient?: string;
    providerId?: string;
    providerSlug?: string;
    status?: string;
    consecutiveFailures?: number;
    circuitOpenUntil?: string | null;
  };
}

export interface DispatchEndpoint {
  id: string;
  url: string;
  secret: string;
  subscribedEvents: string[];
  previousSecret?: string | null;
  previousSecretExpiresAt?: string | null;
}

export interface DeliverWebhookOptions {
  url: string;
  secret: string;
  previousSecret?: string;
  payload: OutboundWebhookEvent;
  fetchFn?: typeof fetch;
  timestampSeconds?: number;
}

export interface DeliverWebhookResult {
  status: number;
  retryAfter: string | null;
}

export type DeliveryDisposition =
  { kind: "delivered" } | { kind: "disabled" } | { kind: "retry"; retryAfterMs: number | null };

export function matchesSubscription(subscribedEvents: string[], eventType: string): boolean {
  if (subscribedEvents.length === 0) return true;
  return subscribedEvents.includes(eventType);
}

export function parseRetryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return null;
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) return null;
  const delta = dateMs - now;
  if (delta <= 0) return null;
  return Math.min(delta, MAX_RETRY_AFTER_MS);
}

export function classifyDelivery(
  status: number,
  retryAfter: string | null,
  now = Date.now(),
): DeliveryDisposition {
  if (status >= 200 && status < 300) return { kind: "delivered" };
  if (status === 410) return { kind: "disabled" };
  return { kind: "retry", retryAfterMs: parseRetryAfterMs(retryAfter, now) };
}

export async function deliverWebhook(
  options: DeliverWebhookOptions,
): Promise<DeliverWebhookResult> {
  const { url, secret, payload } = options;
  const fetchFn = options.fetchFn ?? fetch;
  const timestamp = String(options.timestampSeconds ?? Math.floor(Date.now() / 1000));
  const body = JSON.stringify(payload);
  const secrets =
    options.previousSecret && options.previousSecret !== secret
      ? [secret, options.previousSecret]
      : [secret];
  const signatures = await Promise.all(
    secrets.map((signingSecret) =>
      signStandardWebhooks(payload.id, timestamp, body, signingSecret),
    ),
  );

  const response = await fetchFn(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "svix-id": payload.id,
      "svix-timestamp": timestamp,
      "svix-signature": signatures.join(" "),
    },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
  });

  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
  };
}
