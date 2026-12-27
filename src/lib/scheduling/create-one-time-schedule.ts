import { getDb } from "@/lib/db/db";
import type { D1Db } from "@/lib/db/d1-client";
import { emailMessages, emailProviders } from "@/lib/db/schema";
import type { EmailMessage } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { ConflictError, DomainError, ValidationError } from "@/domain/errors";
import { sha256Hex } from "@/lib/crypto";
import { parseScheduledInstant } from "@/lib/scheduled-at";
import { assertScheduleHorizon, assertScheduledEmailCap } from "@/lib/plan-limits";
import { buildScheduleMetadata, readStoredMetadata } from "./serialize";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 50;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const SCHEDULE_IDEMPOTENCY_PREFIX = "schedule:v1:";

export interface CreateOneTimeScheduleInput {
  organizationId: string;
  apiKeyId?: string;
  idempotencyKey?: string;
  fromAddress: string;
  toAddresses: string[];
  subject: string;
  htmlBody?: string;
  textBody?: string;
  replyToAddress?: string;
  tag?: string;
  emailProviderId?: string;
  scheduledAt: string;
}

export interface CreateOneTimeScheduleResult {
  message: EmailMessage;
  retry: boolean;
}

interface NormalizedScheduleInput {
  organizationId: string;
  apiKeyId?: string;
  idempotencyKey?: string;
  fromAddress: string;
  toAddresses: string[];
  subject: string;
  htmlBody?: string;
  textBody?: string;
  replyToAddress?: string;
  tag?: string;
  emailProviderId?: string;
  scheduledAt: string;
}

export async function createOneTimeSchedule(
  input: CreateOneTimeScheduleInput,
  injectedDb?: D1Db,
): Promise<CreateOneTimeScheduleResult> {
  const db = injectedDb ?? getDb();
  const normalized = normalizeInput(input);
  const fingerprint = await buildFingerprint(normalized);
  const storedIdempotencyKey = normalized.idempotencyKey
    ? `${SCHEDULE_IDEMPOTENCY_PREFIX}${normalized.idempotencyKey}`
    : undefined;

  if (storedIdempotencyKey) {
    const existing = await findByIdempotencyKey(
      db,
      normalized.organizationId,
      storedIdempotencyKey,
    );
    if (existing) return { message: assertMatchingFingerprint(existing, fingerprint), retry: true };
  }

  const providerId = await resolveScheduleProviderId(
    db,
    normalized.organizationId,
    normalized.emailProviderId,
  );

  await assertScheduledEmailCap(normalized.organizationId, db);
  await assertScheduleHorizon(normalized.organizationId, normalized.scheduledAt, db);

  try {
    const [message] = await db
      .insert(emailMessages)
      .values({
        organizationId: normalized.organizationId,
        apiKeyId: normalized.apiKeyId ?? null,
        idempotencyKey: storedIdempotencyKey ?? null,
        fromAddress: normalized.fromAddress,
        replyToAddress: normalized.replyToAddress ?? null,
        toAddresses: JSON.stringify(normalized.toAddresses),
        subject: normalized.subject,
        htmlBody: normalized.htmlBody ?? null,
        textBody: normalized.textBody ?? null,
        tag: normalized.tag ?? null,
        metadata: JSON.stringify(
          buildScheduleMetadata(fingerprint, normalized.idempotencyKey ?? null),
        ),
        isTest: false,
        status: "scheduled",
        scheduledAt: normalized.scheduledAt,
        emailProviderId: providerId ?? null,
      })
      .returning();

    if (!message) throw new Error("Failed to create scheduled email");
    return { message, retry: false };
  } catch (error) {
    if (!storedIdempotencyKey || !isUniqueConstraintError(error)) throw error;
    const existing = await findByIdempotencyKey(
      db,
      normalized.organizationId,
      storedIdempotencyKey,
    );
    if (!existing) throw error;
    return { message: assertMatchingFingerprint(existing, fingerprint), retry: true };
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /unique constraint failed/i.test(error.message);
}

export async function resolveScheduleProviderId(
  db: D1Db,
  organizationId: string,
  emailProviderId: string | undefined,
): Promise<string | undefined> {
  if (!emailProviderId) return undefined;

  const [provider] = await db
    .select({ id: emailProviders.id, isEnabled: emailProviders.isEnabled })
    .from(emailProviders)
    .where(
      and(
        eq(emailProviders.id, emailProviderId),
        eq(emailProviders.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!provider) {
    throw new DomainError("Email provider not found", "NOT_FOUND", 404);
  }
  if (!provider.isEnabled) {
    throw new DomainError(
      "The selected provider is disabled — enable it or continue without a provider override",
      "VALIDATION_ERROR",
      400,
    );
  }
  return provider.id;
}

function normalizeInput(input: CreateOneTimeScheduleInput): NormalizedScheduleInput {
  if (!input.organizationId) {
    throw new ValidationError("organizationId is required");
  }
  const fromAddress = input.fromAddress?.trim() ?? "";
  if (!EMAIL_REGEX.test(fromAddress)) {
    throw new ValidationError("A valid fromAddress is required");
  }
  if (!Array.isArray(input.toAddresses) || input.toAddresses.length === 0) {
    throw new ValidationError("At least one recipient is required");
  }
  if (input.toAddresses.length > MAX_RECIPIENTS) {
    throw new ValidationError(`Too many recipients (max ${MAX_RECIPIENTS})`);
  }
  const toAddresses = input.toAddresses.map((recipient) => recipient.trim());
  if (toAddresses.some((recipient) => !EMAIL_REGEX.test(recipient))) {
    throw new ValidationError("One or more recipient email addresses are invalid");
  }
  const subject = input.subject?.trim() ?? "";
  if (!subject) throw new ValidationError("A subject is required");
  if (!input.htmlBody && !input.textBody) {
    throw new ValidationError("Either htmlBody or textBody is required");
  }
  const replyToAddress = input.replyToAddress?.trim() || undefined;
  if (replyToAddress && !EMAIL_REGEX.test(replyToAddress)) {
    throw new ValidationError("Invalid replyToAddress email address");
  }
  const tag = input.tag?.trim() || undefined;
  if (tag && tag.length > 100) {
    throw new ValidationError("Tag exceeds the 100-character limit");
  }
  const scheduledAt = parseScheduledInstant(input.scheduledAt ?? "");
  if (!scheduledAt) {
    throw new ValidationError(
      "scheduledAt must be an ISO 8601 instant with a timezone offset (for example 2026-11-05T14:30:00.000Z)",
    );
  }
  const idempotencyKey = input.idempotencyKey?.trim() || undefined;
  if (idempotencyKey && idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new ValidationError(
      `idempotencyKey exceeds the ${MAX_IDEMPOTENCY_KEY_LENGTH}-character limit`,
    );
  }

  return {
    organizationId: input.organizationId,
    apiKeyId: input.apiKeyId,
    idempotencyKey,
    fromAddress,
    toAddresses,
    subject,
    htmlBody: input.htmlBody,
    textBody: input.textBody,
    replyToAddress,
    tag,
    emailProviderId: input.emailProviderId?.trim() || undefined,
    scheduledAt,
  };
}

async function buildFingerprint(input: NormalizedScheduleInput): Promise<string> {
  const payload = JSON.stringify({
    version: 1,
    fromAddress: input.fromAddress,
    toAddresses: input.toAddresses,
    subject: input.subject,
    htmlBody: input.htmlBody ?? null,
    textBody: input.textBody ?? null,
    replyToAddress: input.replyToAddress ?? null,
    tag: input.tag ?? null,
    emailProviderId: input.emailProviderId ?? null,
    scheduledAt: input.scheduledAt,
  });
  return sha256Hex(payload);
}

async function findByIdempotencyKey(
  db: D1Db,
  organizationId: string,
  idempotencyKey: string,
): Promise<EmailMessage | null> {
  const [existing] = await db
    .select()
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.organizationId, organizationId),
        eq(emailMessages.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  return existing ?? null;
}

function assertMatchingFingerprint(message: EmailMessage, fingerprint: string): EmailMessage {
  const stored = readStoredMetadata(message.metadata);
  if (!stored || stored.fingerprint !== fingerprint) {
    throw new ConflictError("The idempotency key was already used for a different scheduled email");
  }
  return message;
}
