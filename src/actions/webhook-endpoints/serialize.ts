import type { WebhookEndpoint } from "@/lib/db/schema";
import { parseJson } from "../_lib";

export interface SerializedWebhookEndpoint {
  id: string;
  organizationId: string;
  url: string;
  secret: string;
  subscribedEvents: string[];
  isActive: boolean;
  previousSecretExpiresAt: string | null;
  hasPreviousSecret: boolean;
  createdAt: string;
}

export function serializeWebhookEndpoint(
  row: WebhookEndpoint,
  secret = "",
): SerializedWebhookEndpoint {
  const graceActive =
    row.previousSecret !== null &&
    row.previousSecretExpiresAt !== null &&
    row.previousSecretExpiresAt > new Date().toISOString();

  return {
    id: row.id,
    organizationId: row.organizationId,
    url: row.url,
    secret,
    subscribedEvents: parseJson(row.subscribedEvents, [] as string[]),
    isActive: row.isActive,
    previousSecretExpiresAt: row.previousSecretExpiresAt,
    hasPreviousSecret: graceActive,
    createdAt: row.createdAt,
  };
}
