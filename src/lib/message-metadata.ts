/**
 * Server-owned message metadata.
 *
 * `email_messages.metadata` stores the customer's own metadata. ESIray also
 * needs two durable facts about a message that the schema has no column for:
 * which recipients were skipped because they were suppressed, and how many
 * recipients the message was actually addressed to.
 *
 * Both facts are stored under one reserved key that the server owns:
 *
 * - a customer-supplied payload can never set it (it is stripped before the
 *   message is stored),
 * - it is ignored when an idempotent request is compared with the stored
 *   message, so a retry of the original request still replays the original
 *   outcome,
 * - the public API reports the skipped recipients from it, so an idempotent
 *   replay answers exactly what the original response answered.
 */

export const DELIVERY_METADATA_KEY = "__esiray_delivery";

export interface DeliveryMetadata {
  skippedRecipients: string[];
  recipientCount: number | null;
}

const EMPTY_DELIVERY_METADATA: DeliveryMetadata = {
  skippedRecipients: [],
  recipientCount: null,
};

/**
 * Removes the reserved key from a customer payload.
 */
export function stripServerMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (key === DELIVERY_METADATA_KEY) continue;
    result[key] = value;
  }
  return result;
}

/**
 * Returns the customer metadata without the reserved key.
 */
export function customerMetadataOnly(metadata: Record<string, unknown>): Record<string, unknown> {
  return stripServerMetadata(metadata);
}

/**
 * Merges the server-owned delivery facts into a metadata object.
 */
export function withDeliveryMetadata(
  metadata: Record<string, unknown>,
  delivery: { skippedRecipients: string[]; recipientCount: number },
): Record<string, unknown> {
  const customer = stripServerMetadata(metadata);
  return {
    ...customer,
    [DELIVERY_METADATA_KEY]: {
      skipped_recipients: [...delivery.skippedRecipients],
      recipient_count: delivery.recipientCount,
    },
  };
}

/**
 * Reads the server-owned delivery facts from a stored metadata column.
 */
export function readDeliveryMetadata(metadata: string | null | undefined): DeliveryMetadata {
  if (!metadata) return EMPTY_DELIVERY_METADATA;

  let parsed: unknown;
  try {
    parsed = JSON.parse(metadata);
  } catch {
    return EMPTY_DELIVERY_METADATA;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return EMPTY_DELIVERY_METADATA;
  }

  const reserved = (parsed as Record<string, unknown>)[DELIVERY_METADATA_KEY];
  if (!reserved || typeof reserved !== "object" || Array.isArray(reserved)) {
    return EMPTY_DELIVERY_METADATA;
  }

  const record = reserved as Record<string, unknown>;
  const skipped = Array.isArray(record.skipped_recipients)
    ? record.skipped_recipients.filter((entry): entry is string => typeof entry === "string")
    : [];
  const recipientCount =
    typeof record.recipient_count === "number" && Number.isInteger(record.recipient_count)
      ? record.recipient_count
      : null;

  return { skippedRecipients: skipped, recipientCount };
}
