/**
 * Internal database operations for the send engine.
 *
 * These functions perform the same DB operations as the server actions in
 * `src/actions/`, but they SKIP the `verifyOrgMembership` auth check.
 *
 * Rationale: The send engine is triggered by API key authentication (verified
 * via `verifyApiKey()` in the API route), not by user session cookies. The
 * server actions in `src/actions/` are designed for dashboard UI usage where
 * a user session is always present. The send engine needs to:
 *   1. Create send attempts
 *   2. Update provider health
 *   3. Create provider events
 *   4. Create suppressions
 *   5. Update email message status
 *   6. Update usage ledger
 *
 * All of these require write access to tables that have foreign keys to
 * email_messages. Rather than calling the auth-gated server actions (which
 * would throw 401), we use these internal functions that accept the
 * organizationId directly from the verified API key.
 */

import { getDb } from "@/lib/db/db";
import {
  sendAttempts,
  providerHealth,
  providerEvents,
  providerCatalog,
  suppressions,
  emailMessages,
  emailProviders,
  usageLedger,
  auditLogs,
  sendingDomains,
} from "@/lib/db/schema";
import { eq, and, gt, isNull, gte, lte, inArray, asc, sql, notInArray } from "drizzle-orm";
import { recordDeliveredEmail } from "@/lib/usage-ledger";
import { readDeliveryMetadata, stripServerMetadata } from "@/lib/message-metadata";
import { chunkForQuery } from "@/lib/db/query-chunk";
import {
  buildProviderEventDedupeKey,
  normalizeRecipient,
} from "@/lib/webhooks/provider-event-identity";
import type {
  SendAttempt,
  ProviderHealth,
  ProviderEvent,
  Suppression,
  EmailMessage,
  UsageLedgerEntry,
  AttemptStatus,
  ProviderHealthStatus,
  ProviderEventType,
  SuppressionReason,
  MessageStatus,
  AuditLog,
  AuditActorType,
} from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Send Attempts
// ---------------------------------------------------------------------------

export interface InternalSendAttemptInput {
  emailMessageId: string;
  emailProviderId?: string | null;
  attemptNumber: number;
  status: AttemptStatus;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
  latencyMs?: number;
  costMicros?: string;
}

export async function createSendAttemptInternal(
  input: InternalSendAttemptInput,
): Promise<SendAttempt> {
  const db = getDb();
  const [result] = await db
    .insert(sendAttempts)
    .values({
      emailMessageId: input.emailMessageId,
      emailProviderId: input.emailProviderId ?? null,
      attemptNumber: input.attemptNumber,
      status: input.status,
      providerMessageId: input.providerMessageId || null,
      errorCode: input.errorCode || null,
      errorMessage: input.errorMessage || null,
      latencyMs: input.latencyMs || null,
      costMicros: input.costMicros || "0",
    })
    .returning();

  if (!result) {
    throw new Error("Failed to create send attempt");
  }

  return result;
}

// ---------------------------------------------------------------------------
// Email Messages
// ---------------------------------------------------------------------------

export interface InternalCreateEmailMessageInput {
  organizationId: string;
  apiKeyId?: string;
  idempotencyKey?: string;
  fromAddress: string;
  toAddresses: string[];
  subject?: string;
  tag?: string;
  htmlBody?: string;
  textBody?: string;
  replyToAddress?: string;
  metadata?: Record<string, unknown>;
  isTest?: boolean;
  scheduledAt?: string;
  emailProviderId?: string;
}

export async function createEmailMessageInternal(
  input: InternalCreateEmailMessageInput,
): Promise<EmailMessage> {
  const { message } = await createOrGetEmailMessageInternal(input);
  return message;
}

export interface CreateOrGetEmailMessageResult {
  message: EmailMessage;
  /**
   * True when the idempotency key already had a stored message — the caller
   * should replay the stored outcome instead of processing again.
   */
  retry: boolean;
}

export async function createOrGetEmailMessageInternal(
  input: InternalCreateEmailMessageInput,
): Promise<CreateOrGetEmailMessageResult> {
  const db = getDb();

  if (input.idempotencyKey) {
    const existing = await findEmailMessageByIdempotencyKeyInternal(
      input.organizationId,
      input.idempotencyKey,
    );
    if (existing) {
      return { message: existing, retry: true };
    }
  }

  let result: EmailMessage | undefined;
  try {
    [result] = await db
      .insert(emailMessages)
      .values({
        organizationId: input.organizationId,
        apiKeyId: input.apiKeyId || null,
        idempotencyKey: input.idempotencyKey || null,
        fromAddress: input.fromAddress,
        replyToAddress: input.replyToAddress || null,
        toAddresses: JSON.stringify(input.toAddresses),
        subject: input.subject || null,
        htmlBody: input.htmlBody || null,
        textBody: input.textBody || null,
        tag: input.tag || null,
        metadata: JSON.stringify(stripServerMetadata(input.metadata || {})),
        isTest: input.isTest ?? false,
        status: input.scheduledAt ? "scheduled" : "queued",
        scheduledAt: input.scheduledAt || null,
        emailProviderId: input.emailProviderId || null,
      })
      .returning();
  } catch (error) {
    if (input.idempotencyKey) {
      const existing = await findEmailMessageByIdempotencyKeyInternal(
        input.organizationId,
        input.idempotencyKey,
      );
      if (existing) {
        return { message: existing, retry: true };
      }
    }
    throw error;
  }

  if (!result) {
    throw new Error("Failed to create email message");
  }

  return { message: result, retry: false };
}

export async function findEmailMessageByIdempotencyKeyInternal(
  organizationId: string,
  idempotencyKey: string,
): Promise<EmailMessage | null> {
  const db = getDb();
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

// ---------------------------------------------------------------------------
// Provider Health
// ---------------------------------------------------------------------------

export async function updateProviderHealthInternal(
  emailProviderId: string,
  updates: {
    status?: ProviderHealthStatus;
    consecutiveFailures?: number;
    lastFailureAt?: string | null;
    lastSuccessAt?: string | null;
    circuitOpenUntil?: string | null;
    updatedAt?: string;
  },
): Promise<ProviderHealth> {
  const db = getDb();

  const updateFields: Record<string, unknown> = {};
  if (updates.status !== undefined) updateFields.status = updates.status;
  if (updates.consecutiveFailures !== undefined)
    updateFields.consecutiveFailures = updates.consecutiveFailures;
  if (updates.lastFailureAt !== undefined) updateFields.lastFailureAt = updates.lastFailureAt;
  if (updates.lastSuccessAt !== undefined) updateFields.lastSuccessAt = updates.lastSuccessAt;
  if (updates.circuitOpenUntil !== undefined)
    updateFields.circuitOpenUntil = updates.circuitOpenUntil;
  if (updates.updatedAt !== undefined) updateFields.updatedAt = updates.updatedAt;

  if (Object.keys(updateFields).length === 0) {
    updateFields.updatedAt = new Date().toISOString();
  }

  const [updated] = await db
    .update(providerHealth)
    .set(updateFields)
    .where(eq(providerHealth.emailProviderId, emailProviderId))
    .returning();

  if (updated) {
    return updated;
  }

  const [inserted] = await db
    .insert(providerHealth)
    .values({
      emailProviderId,
      status: (updateFields.status as ProviderHealthStatus) ?? "healthy",
      consecutiveFailures: (updateFields.consecutiveFailures as number | undefined) ?? 0,
      lastFailureAt: (updateFields.lastFailureAt as string | null) ?? null,
      lastSuccessAt: (updateFields.lastSuccessAt as string | null) ?? null,
      circuitOpenUntil: (updateFields.circuitOpenUntil as string | null) ?? null,
      updatedAt: (updateFields.updatedAt as string | undefined) ?? new Date().toISOString(),
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to upsert provider health");
  }

  return inserted;
}

// ---------------------------------------------------------------------------
// Provider Events
// ---------------------------------------------------------------------------

export interface InternalProviderEventInput {
  emailMessageId: string;
  sendAttemptId?: string;
  eventType: ProviderEventType;
  rawPayload?: string;
  occurredAt: string;
  /** The recipient the event is about. */
  recipient?: string;
  /** The provider's own id for the event, when it has one. */
  providerEventId?: string;
}

/**
 * The result of claiming a provider event.
 *
 * `inserted` is true when this delivery is the one that recorded the event.
 * A duplicate delivery (the provider retries until it sees a 2xx) gets the
 * stored row and `inserted: false`, so the caller can skip the side effects
 * that already ran.
 */
export interface ProviderEventClaim {
  event: ProviderEvent;
  inserted: boolean;
}

/**
 * Claims an inbound provider event.
 *
 * The insert is the atomic claim: the dedupe key is UNIQUE, so exactly one
 * delivery of an event records it and every replay conflicts. The insert
 * therefore decides whether the event is new — there is no read-then-write
 * race between two workers.
 */
export async function createProviderEventInternal(
  input: InternalProviderEventInput,
): Promise<ProviderEventClaim> {
  const db = getDb();
  const recipient = normalizeRecipient(input.recipient);
  const providerEventId = (input.providerEventId ?? "").trim();
  const dedupeKey = buildProviderEventDedupeKey({
    attemptKey: input.sendAttemptId || input.emailMessageId,
    eventType: input.eventType,
    recipient,
    providerEventId,
    occurredAt: input.occurredAt,
  });

  const [inserted] = await db
    .insert(providerEvents)
    .values({
      emailMessageId: input.emailMessageId,
      sendAttemptId: input.sendAttemptId || null,
      eventType: input.eventType,
      rawPayload: input.rawPayload || null,
      occurredAt: input.occurredAt,
      recipient,
      providerEventId,
      dedupeKey,
    })
    .onConflictDoNothing({ target: providerEvents.dedupeKey })
    .returning();

  if (inserted) {
    return { event: inserted, inserted: true };
  }

  const [existing] = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.dedupeKey, dedupeKey))
    .limit(1);

  if (!existing) {
    throw new Error("Failed to claim provider event");
  }

  return { event: existing, inserted: false };
}

/**
 * Records that the state transitions of a provider event were applied.
 */
export async function markProviderEventStateAppliedInternal(eventId: string): Promise<void> {
  const db = getDb();
  await db
    .update(providerEvents)
    .set({ stateAppliedAt: new Date().toISOString() })
    .where(eq(providerEvents.id, eventId));
}

/**
 * Records that a provider event was published to the outbound fan-out queue.
 */
export async function markProviderEventFanoutSentInternal(eventId: string): Promise<void> {
  const db = getDb();
  await db
    .update(providerEvents)
    .set({ fanoutSentAt: new Date().toISOString() })
    .where(eq(providerEvents.id, eventId));
}

// ---------------------------------------------------------------------------
// Suppressions
// ---------------------------------------------------------------------------

export async function createSuppressionInternal(input: {
  organizationId: string;
  emailAddress: string;
  reason: SuppressionReason;
  sourceProviderId?: string;
  sourceEventId?: string;
  note?: string;
}): Promise<Suppression | null> {
  const db = getDb();
  const trimmedEmail = input.emailAddress.trim().toLowerCase();

  const [result] = await db
    .insert(suppressions)
    .values({
      organizationId: input.organizationId,
      emailAddress: trimmedEmail,
      reason: input.reason,
      sourceProviderId: input.sourceProviderId || null,
      sourceEventId: input.sourceEventId || null,
      note: input.note || null,
    })
    .onConflictDoNothing()
    .returning();

  return result || null;
}

export interface SuppressionCheckResult {
  emailAddress: string;
  reason: SuppressionReason;
}

export async function checkSuppressions(
  organizationId: string,
  emailAddresses: string[],
): Promise<SuppressionCheckResult[]> {
  const db = getDb();
  const trimmedEmails = Array.from(
    new Set(
      emailAddresses.map((email) => email.trim().toLowerCase()).filter((email) => email.length > 0),
    ),
  );

  if (trimmedEmails.length === 0) return [];

  const rows: Array<{ emailAddress: string; reason: string }> = [];
  for (const group of chunkForQuery(trimmedEmails, 1)) {
    const chunkRows = await db
      .select({
        emailAddress: suppressions.emailAddress,
        reason: suppressions.reason,
      })
      .from(suppressions)
      .where(
        and(
          eq(suppressions.organizationId, organizationId),
          inArray(suppressions.emailAddress, group),
        ),
      );
    rows.push(...chunkRows);
  }

  return rows.map((row) => ({
    emailAddress: row.emailAddress,
    reason: row.reason as SuppressionReason,
  }));
}

// ---------------------------------------------------------------------------
// Email Messages
// ---------------------------------------------------------------------------

export async function updateEmailMessageInternal(
  messageId: string,
  updates: {
    status?: MessageStatus;
    finalProviderId?: string | null;
    attemptCount?: number;
    totalCostMicros?: string;
    completedAt?: string | null;
    metadata?: string;
  },
): Promise<EmailMessage> {
  const db = getDb();

  const updateFields: Record<string, unknown> = {};
  if (updates.status !== undefined) updateFields.status = updates.status;
  if (updates.finalProviderId !== undefined) updateFields.finalProviderId = updates.finalProviderId;
  if (updates.attemptCount !== undefined) updateFields.attemptCount = updates.attemptCount;
  if (updates.totalCostMicros !== undefined) updateFields.totalCostMicros = updates.totalCostMicros;
  if (updates.completedAt !== undefined) updateFields.completedAt = updates.completedAt;
  if (updates.metadata !== undefined) updateFields.metadata = updates.metadata;

  const [result] = await db
    .update(emailMessages)
    .set(updateFields)
    .where(eq(emailMessages.id, messageId))
    .returning();

  if (!result) {
    throw new Error("Failed to update email message");
  }

  return result;
}

/**
 * Resolves a message whose delivery outcome was unknown.
 *
 * The update only applies while the message is still in `pending_reconciliation`,
 * so the caller that moves it out of that state owns the resolution: a
 * retried webhook, a concurrent one and the nightly reconciliation pass all
 * find the message already resolved and cannot resolve — or therefore bill —
 * the same email twice. Returns the updated row, or null when another actor
 * got there first.
 */
export async function resolvePendingMessageDeliveryInternal(
  messageId: string,
  status: MessageStatus,
  completedAt: string,
): Promise<EmailMessage | null> {
  const db = getDb();

  const [result] = await db
    .update(emailMessages)
    .set({ status, completedAt })
    .where(and(eq(emailMessages.id, messageId), eq(emailMessages.status, "pending_reconciliation")))
    .returning();

  return result ?? null;
}

/**
 * The message statuses a provider event may not overwrite.
 *
 * A failure is terminal: once a message bounced, complained or failed, a
 * later provider event — a late "delivered" for another recipient of the
 * same message, for example — must not revive it. The event itself is still
 * recorded and still fanned out; only the message status is frozen.
 */
const TERMINAL_MESSAGE_STATUSES: MessageStatus[] = [
  "bounced",
  "failed",
  "all_providers_failed",
  "cancelled",
];

/**
 * Applies a provider delivery outcome to the message.
 *
 * The update is conditional on the message not being in a terminal failure
 * status, so the first failure wins and a later delivery event cannot
 * overwrite it.
 *
 * @returns The updated row, or null when the message is already terminal.
 */
export async function applyProviderMessageOutcomeInternal(
  messageId: string,
  status: MessageStatus,
  completedAt: string,
): Promise<EmailMessage | null> {
  const db = getDb();

  const [result] = await db
    .update(emailMessages)
    .set({ status, completedAt })
    .where(
      and(
        eq(emailMessages.id, messageId),
        notInArray(emailMessages.status, TERMINAL_MESSAGE_STATUSES),
      ),
    )
    .returning();

  return result ?? null;
}

// ---------------------------------------------------------------------------
// Stored send outcome (idempotent retries)
// ---------------------------------------------------------------------------

export interface StoredProviderFailure {
  providerId: string;
  providerName: string;
  providerSlug: string;
  errorCode: string;
  errorMessage: string;
}

export interface StoredSendOutcome {
  status: MessageStatus;
  providerSlug: string | null;
  providerName: string | null;
  providerMessageId: string | null;
  costMicros: string | null;
  latencyMs: number | null;
  error?: string;
  failures: StoredProviderFailure[];
  /**
   * Recipients that were skipped because they were suppressed. The send went
   * to the remaining recipients.
   */
  skippedRecipients: string[];
}

/**
 * Replays the stored delivery outcome for an idempotent retry: message
 * status plus the original provider, provider message id, cost, latency and
 * per-provider failure diagnostics reconstructed from the stored attempts.
 */
const FAILURE_STATUSES: ReadonlySet<MessageStatus> = new Set([
  "failed",
  "bounced",
  "all_providers_failed",
]);

function isFailureStatus(status: MessageStatus): boolean {
  return FAILURE_STATUSES.has(status);
}

export async function fetchStoredSendOutcomeInternal(
  messageId: string,
): Promise<StoredSendOutcome | null> {
  const message = await fetchEmailMessageInternal(messageId);
  if (!message) return null;

  const db = getDb();
  const attempts = await db
    .select({
      attempt: sendAttempts,
      providerSlug: providerCatalog.slug,
      providerName: emailProviders.displayName,
    })
    .from(sendAttempts)
    .leftJoin(emailProviders, eq(sendAttempts.emailProviderId, emailProviders.id))
    .leftJoin(providerCatalog, eq(emailProviders.providerId, providerCatalog.id))
    .where(eq(sendAttempts.emailMessageId, messageId))
    .orderBy(asc(sendAttempts.attemptNumber));

  const failures: StoredProviderFailure[] = attempts
    .filter(
      (entry) =>
        entry.attempt.status !== "success" &&
        typeof entry.attempt.errorCode === "string" &&
        entry.attempt.errorCode !== "",
    )
    .map((entry) => ({
      providerId: entry.attempt.emailProviderId ?? "",
      providerName: entry.providerName ?? "Email provider",
      providerSlug: entry.providerSlug ?? "unknown",
      errorCode: entry.attempt.errorCode as string,
      errorMessage: entry.attempt.errorMessage ?? "Provider rejected the message",
    }));

  let successAttempt: (typeof attempts)[number] | undefined;
  for (let i = attempts.length - 1; i >= 0; i -= 1) {
    const entry = attempts[i];
    if (entry?.attempt.status === "success") {
      successAttempt = entry;
      break;
    }
  }
  const latencyMs = attempts.reduce((total, entry) => total + (entry.attempt.latencyMs ?? 0), 0);

  const outcome: StoredSendOutcome = {
    status: message.status as MessageStatus,
    providerSlug: successAttempt?.providerSlug ?? null,
    providerName: successAttempt?.providerName ?? null,
    providerMessageId: successAttempt?.attempt.providerMessageId ?? null,
    costMicros: message.totalCostMicros || null,
    latencyMs: attempts.length > 0 ? latencyMs : null,
    failures,
    skippedRecipients: readDeliveryMetadata(message.metadata).skippedRecipients,
  };

  if (failures.length > 0 && isFailureStatus(outcome.status)) {
    const details = failures
      .map(
        (failure) =>
          `${failure.providerSlug} (${failure.providerName}): ${failure.errorCode} — ${failure.errorMessage}`,
      )
      .join("; ");
    outcome.error = `Original send outcome — ${details}`;
  }

  return outcome;
}

// ---------------------------------------------------------------------------
// Email Messages
// ---------------------------------------------------------------------------

export async function fetchEmailMessageInternal(messageId: string): Promise<EmailMessage | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(emailMessages)
    .where(eq(emailMessages.id, messageId))
    .limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Usage Ledger
// ---------------------------------------------------------------------------

/**
 * Books delivered emails against the organization's usage ledger.
 *
 * `emailCount` is the number of recipients the delivery covered — the plan's
 * included volume is counted per recipient, not per message.
 */
export async function incrementUsageInternal(
  organizationId: string,
  costMicros: string,
  emailCount: number,
): Promise<void> {
  await recordDeliveredEmail(getDb(), organizationId, costMicros, emailCount, new Date());
}

// ---------------------------------------------------------------------------
// Internal Usage Ledger (no auth check)
// ---------------------------------------------------------------------------

export async function getCurrentUsageInternal(organizationId: string): Promise<{
  periodStart: string;
  periodEnd: string;
  emailsSent: number;
  totalCostMicros: string;
  planIncludedVolume: number;
  overageCount: number;
} | null> {
  const db = getDb();
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

  const [entry] = await db
    .select({
      periodStart: usageLedger.periodStart,
      periodEnd: usageLedger.periodEnd,
      emailsSent: usageLedger.emailsSent,
      totalCostMicros: usageLedger.totalCostMicros,
      planIncludedVolume: usageLedger.planIncludedVolume,
      overageCount: usageLedger.overageCount,
    })
    .from(usageLedger)
    .where(
      and(eq(usageLedger.organizationId, organizationId), eq(usageLedger.periodStart, periodStart)),
    )
    .limit(1);

  if (!entry) {
    return null;
  }

  return entry;
}

// ---------------------------------------------------------------------------
// Sending Domains
// ---------------------------------------------------------------------------

export async function isFromDomainRegistered(
  organizationId: string,
  fromAddress: string,
): Promise<boolean> {
  const domain = extractDomain(fromAddress);
  if (!domain) return false;

  const db = getDb();
  const [row] = await db
    .select({ id: sendingDomains.id })
    .from(sendingDomains)
    .where(
      and(eq(sendingDomains.organizationId, organizationId), eq(sendingDomains.domain, domain)),
    )
    .limit(1);
  return row !== undefined;
}

function extractDomain(fromAddress: string): string | null {
  const atIndex = fromAddress.lastIndexOf("@");
  if (atIndex === -1 || atIndex === fromAddress.length - 1) return null;
  const domain = fromAddress
    .slice(atIndex + 1)
    .trim()
    .toLowerCase();
  return domain.length > 0 ? domain : null;
}

// ---------------------------------------------------------------------------
// Message Processing Claim
// ---------------------------------------------------------------------------

export async function claimMessageForProcessingInternal(
  messageId: string,
): Promise<EmailMessage | null> {
  const db = getDb();
  const [claimed] = await db
    .update(emailMessages)
    .set({ status: "sending" })
    .where(
      and(eq(emailMessages.id, messageId), inArray(emailMessages.status, ["queued", "scheduled"])),
    )
    .returning();

  return claimed ?? null;
}

// ---------------------------------------------------------------------------
// Audit Logs
// ---------------------------------------------------------------------------

export interface InternalAuditLogInput {
  organizationId: string;
  actorType: AuditActorType;
  actorUserId?: string | null;
  actorApiKeyId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function createAuditLogInternal(input: InternalAuditLogInput): Promise<AuditLog> {
  const db = getDb();
  const [result] = await db
    .insert(auditLogs)
    .values({
      organizationId: input.organizationId,
      actorType: input.actorType,
      actorUserId: input.actorUserId ?? null,
      actorApiKeyId: input.actorApiKeyId ?? null,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metadata: JSON.stringify(input.metadata ?? {}),
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    })
    .returning();

  if (!result) {
    throw new Error("Failed to create audit log");
  }

  return result;
}
