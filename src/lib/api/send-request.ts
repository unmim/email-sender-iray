import { ValidationError } from "@/domain/errors";

/**
 * The request fields `POST /api/v1/send` accepts.
 *
 * Unknown fields are rejected so a typo (`replyTo` instead of `reply_to`)
 * cannot silently drop a value the customer believes was sent.
 */
export const SEND_REQUEST_FIELDS = [
  "from",
  "to",
  "subject",
  "html",
  "text",
  "reply_to",
  "tag",
  "idempotency_key",
  "metadata",
] as const;

const MAX_RECIPIENTS = 50;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ParsedSendRequest {
  from: string;
  to: string[];
  subject: string;
  html?: string;
  text?: string;
  replyTo?: string;
  tag?: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Validates the body of `POST /api/v1/send`.
 *
 * Throws a `ValidationError` (HTTP 400) with the message the endpoint has
 * always returned, so existing clients keep matching on the same text.
 */
export function parseSendRequest(body: Record<string, unknown>): ParsedSendRequest {
  const from = body.from;
  if (!from || typeof from !== "string") {
    throw new ValidationError("Missing or invalid 'from' field");
  }

  const to = body.to;
  if (!to || !Array.isArray(to) || to.length === 0) {
    throw new ValidationError("Missing or invalid 'to' field (must be non-empty array)");
  }

  const subject = body.subject;
  if (!subject || typeof subject !== "string") {
    throw new ValidationError("Missing or invalid 'subject' field");
  }

  if (!EMAIL_PATTERN.test(from)) {
    throw new ValidationError("Invalid 'from' email address");
  }

  for (const recipient of to) {
    if (typeof recipient !== "string" || !EMAIL_PATTERN.test(recipient)) {
      throw new ValidationError(`Invalid 'to' email address: ${String(recipient)}`);
    }
  }

  if (to.length > MAX_RECIPIENTS) {
    throw new ValidationError(`Too many recipients (max ${MAX_RECIPIENTS})`);
  }

  const html = optionalString(body.html, "html");
  const text = optionalString(body.text, "text");
  const replyTo = optionalString(body.reply_to, "reply_to");
  const tag = optionalString(body.tag, "tag");
  const idempotencyKey = optionalString(body.idempotency_key, "idempotency_key");

  if (replyTo !== undefined && replyTo.length > 0 && !EMAIL_PATTERN.test(replyTo)) {
    throw new ValidationError("Invalid 'reply_to' email address");
  }

  if (!html && !text) {
    throw new ValidationError("Either 'html' or 'text' body is required");
  }

  return {
    from,
    to: to as string[],
    subject,
    html,
    text,
    replyTo,
    tag,
    idempotencyKey,
    metadata: parseMetadata(body.metadata),
  };
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ValidationError(`'${field}' must be a string`);
  }
  return value;
}

function parseMetadata(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError("'metadata' must be an object");
  }
  return value as Record<string, unknown>;
}
