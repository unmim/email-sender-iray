/**
 * Idempotency-key payload comparison for the public send endpoint.
 *
 * A repeated `idempotency_key` must replay the original outcome. It must
 * never replay that outcome for a *different* request: a client that reuses a
 * key by mistake would otherwise receive a success for an email it never
 * asked ESIray to send. When the payload differs, the API rejects the request
 * with `409 IDEMPOTENCY_KEY_REUSED` and sends nothing.
 *
 * The comparison is on the content that becomes the email, not on the JSON
 * encoding of the request: metadata is compared key-order-insensitively and
 * an omitted field matches a stored empty value.
 */

import { stripServerMetadata } from "@/lib/message-metadata";

export interface SendIdempotencyPayload {
  from: string;
  to: string[];
  subject?: string;
  html?: string;
  text?: string;
  replyTo?: string;
  tag?: string;
  metadata?: Record<string, unknown>;
}

export interface StoredSendPayload {
  fromAddress: string;
  toAddresses: string;
  subject: string | null;
  htmlBody: string | null;
  textBody: string | null;
  replyToAddress: string | null;
  tag: string | null;
  metadata: string | null;
}

function parseArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string");
  } catch {
    return [];
  }
}

function parseObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Stable JSON: object keys are sorted recursively so two metadata objects
 * with the same content compare equal regardless of key order. Array order is
 * preserved — it is part of the request.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(",")}}`;
}

function normalizeText(value: string | null | undefined): string {
  return value ?? "";
}

/**
 * True when the stored message was created from exactly this payload.
 */
export function idempotencyPayloadMatches(
  payload: SendIdempotencyPayload,
  stored: StoredSendPayload,
): boolean {
  const storedRecipients = parseArray(stored.toAddresses);
  if (payload.from !== stored.fromAddress) return false;
  if (payload.to.length !== storedRecipients.length) return false;
  if (!payload.to.every((recipient, index) => recipient === storedRecipients[index])) return false;
  if (normalizeText(payload.subject) !== normalizeText(stored.subject)) return false;
  if (normalizeText(payload.html) !== normalizeText(stored.htmlBody)) return false;
  if (normalizeText(payload.text) !== normalizeText(stored.textBody)) return false;
  if (normalizeText(payload.replyTo) !== normalizeText(stored.replyToAddress)) return false;
  if (normalizeText(payload.tag) !== normalizeText(stored.tag)) return false;
  // The server-owned delivery facts (skipped recipients) are written to the
  // stored metadata after the send. They are not part of the customer's
  // request, so they are ignored on both sides of the comparison.
  return (
    stableStringify(stripServerMetadata(payload.metadata ?? {})) ===
    stableStringify(stripServerMetadata(parseObject(stored.metadata)))
  );
}
