/**
 * Reconciliation of `pending_reconciliation` messages (J8.2).
 *
 * Resolves uncertain sends to an honest outcome, strictly per documented
 * provider capability (capabilities.ts):
 * - Resend re-issue: re-send the identical payload with the original
 *   `Idempotency-Key` — Resend replays the original email id without
 *   re-delivering, so the outcome is recoverable without a duplicate.
 * - Resend probe: for attempts where a providerMessageId was stored, ask
 *   Resend for `last_event` (webhook-independent resolution).
 * - No capability: left for operator decision — the provider's own
 *   dashboard is the source of truth, and ESIray never auto-resends
 *   without a provably idempotent mechanism.
 *
 * Every resolution writes an audit record (actor=system) and a send attempt
 * row; only accepted deliveries increment usage; bounced resolutions create
 * suppressions (closing the "bounce from an ambiguously-delivered send"
 * gap); failed or conflicting re-issues leave the message in
 * pending_reconciliation for the next cycle or for an operator.
 */

import type { D1Db } from "../db/d1-client";
import {
  auditLogs,
  emailMessages,
  emailProviders,
  providerCatalog,
  providerEvents,
  sendAttempts,
  suppressions,
} from "../db/schema";
import { and, asc, eq, lte, inArray } from "drizzle-orm";
import { decryptCredentials } from "../provider-credentials";
import { getAdapter } from "../providers";
import { buildSendParams } from "../send-params";
import { resolveEstimatedCostMicros } from "../provider-cost";
import { recordDeliveredEmail } from "../usage-ledger";
import { readDeliveryMetadata } from "../message-metadata";
import { chunkForQuery } from "../db/query-chunk";
import { buildProviderEventDedupeKey } from "../webhooks/provider-event-identity";
import { parseJson } from "../crypto";
import { logError } from "../logging";
import type { SendParams, SendResult, EmailProviderWithHealth } from "../providers/types";
import type {
  EmailMessage,
  MessageStatus,
  ProviderEventType,
  SendAttempt,
  SuppressionReason,
} from "../db/schema";
import type { EmailProvider } from "../db/schema";
import { getReconciliationCapabilities } from "./capabilities";
import { probeResendEmailStatus } from "./resend-probe";

const MILLISECONDS_PER_HOUR = 60 * 60 * 1000;

/** Webhooks get this long to resolve the outcome before reconciliation acts. */
export const RECONCILIATION_GRACE_MS = MILLISECONDS_PER_HOUR;

/** Resend keeps idempotency keys ~24h; older messages are not re-issued. */
export const REISSUE_MAX_AGE_MS = 23 * MILLISECONDS_PER_HOUR;

export interface ReconciliationSummary {
  examined: number;
  reissued: number;
  probeResolved: number;
  probeAwaitingResolution: number;
  reissueFailed: number;
  leftForOperator: number;
  errored: number;
}

interface AttemptWithProvider {
  attempt: SendAttempt;
  providerRow: EmailProvider | null;
  catalogSlug: string | null;
  catalogCostPerEmailMicros: string | null;
}

type StepOutcome = "resolved" | "await" | "skip";

export async function reconcilePendingMessages(
  db: D1Db,
  now: number = Date.now(),
): Promise<ReconciliationSummary> {
  const graceCutoff = new Date(now - RECONCILIATION_GRACE_MS).toISOString();
  const pending = await db
    .select()
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.status, "pending_reconciliation"),
        lte(emailMessages.createdAt, graceCutoff),
      ),
    );

  const summary: ReconciliationSummary = {
    examined: pending.length,
    reissued: 0,
    probeResolved: 0,
    probeAwaitingResolution: 0,
    reissueFailed: 0,
    leftForOperator: 0,
    errored: 0,
  };

  for (const message of pending) {
    try {
      await resolvePendingMessage(db, message, now, summary);
    } catch (error) {
      logError("reconciliation.message_failed", error, { messageId: message.id });
      summary.errored += 1;
    }
  }

  return summary;
}

async function resolvePendingMessage(
  db: D1Db,
  message: EmailMessage,
  now: number,
  summary: ReconciliationSummary,
): Promise<void> {
  const attempts = await fetchAttemptsWithProviders(db, message.id);
  const candidate = pickProviderCandidate(attempts);
  if (!candidate) {
    summary.leftForOperator += 1;
    return;
  }

  const capabilities = getReconciliationCapabilities(candidate.catalogSlug ?? "");

  const providerMessageId = candidate.providerMessageId;
  if (capabilities.statusProbe && typeof providerMessageId === "string") {
    const probeCandidate: AttemptWithProvider & {
      providerMessageId: string;
    } = { ...candidate, providerMessageId };
    const outcome = await resolveByProbe(db, message, probeCandidate, now);
    if (outcome === "resolved") {
      summary.probeResolved += 1;
      return;
    }
    if (outcome === "await") {
      summary.probeAwaitingResolution += 1;
      return;
    }
  }

  const withinReissueWindow = new Date(message.createdAt).getTime() >= now - REISSUE_MAX_AGE_MS;

  if (capabilities.idempotentReissue && withinReissueWindow) {
    const outcome = await resolveByReissue(db, message, candidate, now);
    if (outcome === "resolved") summary.reissued += 1;
    else summary.reissueFailed += 1;
    return;
  }

  summary.leftForOperator += 1;
}

function pickProviderCandidate(
  attempts: AttemptWithProvider[],
): (AttemptWithProvider & { providerMessageId: string | null }) | null {
  for (const entry of attempts) {
    if (!entry.providerRow || !entry.catalogSlug) continue;
    const capabilities = getReconciliationCapabilities(entry.catalogSlug);
    if (!capabilities.idempotentReissue && !capabilities.statusProbe) continue;
    return { ...entry, providerMessageId: entry.attempt.providerMessageId || null };
  }
  return null;
}

async function fetchAttemptsWithProviders(
  db: D1Db,
  messageId: string,
): Promise<AttemptWithProvider[]> {
  const rows = await db
    .select({
      attempt: sendAttempts,
      providerRow: emailProviders,
      catalogSlug: providerCatalog.slug,
      catalogCostPerEmailMicros: providerCatalog.baseCostPerEmailMicros,
    })
    .from(sendAttempts)
    .leftJoin(emailProviders, eq(sendAttempts.emailProviderId, emailProviders.id))
    .leftJoin(providerCatalog, eq(emailProviders.providerId, providerCatalog.id))
    .where(eq(sendAttempts.emailMessageId, messageId))
    .orderBy(asc(sendAttempts.attemptNumber));

  return rows.map((row) => ({
    attempt: row.attempt,
    providerRow: row.providerRow,
    catalogSlug: row.catalogSlug ?? null,
    catalogCostPerEmailMicros: row.catalogCostPerEmailMicros ?? null,
  }));
}

/**
 * The recipients the message was actually addressed to.
 *
 * The send engine skips suppressed recipients, so the deliverable subset is
 * the payload the provider already saw. The reconciliation re-issue has to
 * replay exactly that payload — Resend rejects a replay whose payload differs
 * from the original request.
 */
async function fetchDeliverableRecipients(db: D1Db, message: EmailMessage): Promise<string[]> {
  const recipients = parseJson<string[]>(message.toAddresses, []);
  if (recipients.length === 0) return recipients;

  const normalized = recipients
    .map((recipient) => recipient.trim().toLowerCase())
    .filter((recipient) => recipient.length > 0);
  if (normalized.length === 0) return recipients;

  const rows: Array<{ emailAddress: string }> = [];
  for (const group of chunkForQuery(normalized, 1)) {
    const chunkRows = await db
      .select({ emailAddress: suppressions.emailAddress })
      .from(suppressions)
      .where(
        and(
          eq(suppressions.organizationId, message.organizationId),
          inArray(suppressions.emailAddress, group),
        ),
      );
    rows.push(...chunkRows);
  }

  const suppressed = new Set(rows.map((row) => row.emailAddress.trim().toLowerCase()));
  return recipients.filter((recipient) => !suppressed.has(recipient.trim().toLowerCase()));
}

/**
 * How many recipients a delivery of this message covered.
 *
 * The count is the number of recipients the send was addressed to (the
 * suppressed ones were skipped), because the plan's included volume is
 * counted per recipient.
 */
function deliveredRecipientCount(message: EmailMessage, deliverableRecipients: number): number {
  const stored = readDeliveryMetadata(message.metadata).recipientCount;
  return stored ?? deliverableRecipients;
}

/**
 * Probe path: ask Resend for `last_event` of a stored provider message id.
 * Returns "await" when the outcome cannot be determined so the message is
 * re-probed on the next nightly run; it is never re-issued while a stored
 * provider message id exists (the send may already have been accepted).
 */
async function resolveByProbe(
  db: D1Db,
  message: EmailMessage,
  candidate: AttemptWithProvider & { providerMessageId: string },
  now: number,
): Promise<StepOutcome> {
  const providerRow = candidate.providerRow!;
  const credentials = await decryptCredentials(providerRow.encryptedCredentials);
  const probe = await probeResendEmailStatus(
    candidate.providerMessageId,
    credentials.api_key ?? "",
  );

  if (!probe || probe.outcome === "unresolved") return "await";

  const eventType: ProviderEventType = probe.outcome;
  const resolvedStatus = probe.outcome === "bounced" ? "bounced" : "delivered";

  await recordProviderEvent(db, message.id, candidate.attempt.id, eventType, now);
  await recordResolutionAudit(db, message.organizationId, {
    action: "reconciliation.resend_probe",
    metadata: {
      messageId: message.id,
      providerMessageId: candidate.providerMessageId,
      lastEvent: probe.lastEvent,
      resolvedStatus,
    },
  });

  if (!message.isTest && (probe.outcome === "bounced" || probe.outcome === "complained")) {
    await recordSuppressionForResolution(
      db,
      message,
      providerRow.id,
      probe.outcome === "bounced" ? "bounced" : "complained",
    );
  }

  await updateMessageStatus(db, message.id, resolvedStatus, providerRow.id, now);
  if (resolvedStatus === "delivered" && !message.isTest) {
    // The cost of this delivery was stored on the message when the attempt
    // was made and was never counted (the engine only counts deliveries it
    // confirmed itself). Counting it here keeps the usage ledger in step with
    // the message's stored cost.
    const deliverableRecipients = await fetchDeliverableRecipients(db, message);
    await recordDeliveredEmail(
      db,
      message.organizationId,
      message.totalCostMicros,
      deliveredRecipientCount(message, deliverableRecipients.length),
      new Date(now),
    );
  }

  return "resolved";
}

/**
 * Re-issue path: replay the identical payload with the original
 * `Idempotency-Key`. On success the message resolves to delivered (Resend
 * echoed the original email id without re-delivering) but stays in
 * pending_reconciliation on failures or conflicts — the next cycle retries
 * the re-issue, and unresolved rows are surfaced to operators.
 */
async function resolveByReissue(
  db: D1Db,
  message: EmailMessage,
  candidate: AttemptWithProvider,
  now: number,
): Promise<StepOutcome> {
  const providerRow = candidate.providerRow!;
  const provider = toProviderWithHealth(
    providerRow,
    candidate.catalogSlug ?? "",
    candidate.catalogCostPerEmailMicros,
  );

  let result: SendResult;
  let credentials: Record<string, string>;
  try {
    credentials = await decryptCredentials(providerRow.encryptedCredentials);
    const adapter = getAdapter(provider.providerSlug);
    if (!adapter) throw new Error("ADAPTER_MISSING");
    const deliverableRecipients = await fetchDeliverableRecipients(db, message);
    if (deliverableRecipients.length === 0) {
      // Every recipient is suppressed — there is nobody to re-issue to.
      return "skip";
    }
    const sendParams: SendParams = buildSendParams(message, provider, deliverableRecipients);
    result = await adapter.send(sendParams, credentials);
  } catch (error) {
    await recordFailureAttempt(db, message, provider, candidate, now, error);
    await recordResolutionAudit(db, message.organizationId, {
      action: "reconciliation.resend_reissue",
      metadata: {
        messageId: message.id,
        outcome: "failed",
        providerId: provider.id,
      },
    });
    return "await";
  }

  await recordReissueAttempt(db, message, provider, candidate, result, now);

  if (!result.success) {
    await recordResolutionAudit(db, message.organizationId, {
      action: "reconciliation.resend_reissue",
      metadata: {
        messageId: message.id,
        outcome: "rejected",
        providerId: provider.id,
        errorCode: result.errorCode ?? "UNKNOWN",
      },
    });
    return "await";
  }

  await recordResolutionAudit(db, message.organizationId, {
    action: "reconciliation.resend_reissue",
    metadata: {
      messageId: message.id,
      outcome: "accepted",
      providerMessageId: result.providerMessageId ?? null,
    },
  });

  await resolveMessageDelivered(db, message, provider, now);
  return "resolved";
}

function toProviderWithHealth(
  providerRow: EmailProvider,
  providerSlug: string,
  catalogCostPerEmailMicros: string | null,
): EmailProviderWithHealth {
  return {
    id: providerRow.id,
    providerSlug,
    displayName: providerRow.displayName,
    encryptedCredentials: providerRow.encryptedCredentials,
    isEnabled: providerRow.isEnabled,
    priority: providerRow.priority,
    costOverrideMicros: providerRow.costOverrideMicros,
    catalogCostPerEmailMicros,
    dailyLimit: providerRow.dailyLimit,
    monthlyLimit: providerRow.monthlyLimit,
    health: null,
  };
}

async function nextAttemptNumber(db: D1Db, message: EmailMessage): Promise<number> {
  const rows = await db
    .select({ attemptNumber: sendAttempts.attemptNumber })
    .from(sendAttempts)
    .where(eq(sendAttempts.emailMessageId, message.id));
  return rows.reduce((max, row) => Math.max(max, row.attemptNumber), 0) + 1;
}

async function recordReissueAttempt(
  db: D1Db,
  message: EmailMessage,
  provider: EmailProviderWithHealth,
  candidate: AttemptWithProvider,
  result: SendResult,
  now: number,
): Promise<void> {
  await db.insert(sendAttempts).values({
    id: crypto.randomUUID(),
    emailMessageId: message.id,
    emailProviderId: provider.id,
    attemptNumber: candidate.attempt.attemptNumber + 1,
    status: result.success ? "success" : "failed",
    providerMessageId: result.providerMessageId || null,
    errorCode: result.errorCode || null,
    errorMessage: result.errorMessage || null,
    latencyMs: result.latencyMs || null,
    costMicros: resolveReissueCostMicros(provider, result.costMicros),
    createdAt: new Date(now).toISOString(),
  });
}

async function recordFailureAttempt(
  db: D1Db,
  message: EmailMessage,
  provider: EmailProviderWithHealth,
  candidate: AttemptWithProvider,
  now: number,
  error: unknown,
): Promise<void> {
  await db.insert(sendAttempts).values({
    id: crypto.randomUUID(),
    emailMessageId: message.id,
    emailProviderId: provider.id,
    attemptNumber: candidate.attempt.attemptNumber + 1,
    status: "failed",
    errorCode: "RECONCILIATION_ERROR",
    errorMessage:
      error instanceof Error ? error.message : "Reconciliation attempt could not be executed",
    costMicros: "0",
    createdAt: new Date(now).toISOString(),
  });
}

async function recordProviderEvent(
  db: D1Db,
  messageId: string,
  sendAttemptId: string | null,
  eventType: ProviderEventType,
  now: number,
): Promise<void> {
  const occurredAt = new Date(now).toISOString();
  await db
    .insert(providerEvents)
    .values({
      emailMessageId: messageId,
      sendAttemptId: sendAttemptId || null,
      eventType,
      occurredAt,
      recipient: "",
      providerEventId: "",
      dedupeKey: buildProviderEventDedupeKey({
        attemptKey: sendAttemptId || messageId,
        eventType,
        recipient: "",
        providerEventId: "",
        occurredAt,
      }),
      // The reconciler resolved the outcome itself, so the state transitions
      // are already applied. Reconciliation resolutions are not published to
      // the outbound fan-out (only provider deliveries are), so that marker
      // stays null — the row is terminal by construction.
      stateAppliedAt: occurredAt,
    })
    .onConflictDoNothing({ target: providerEvents.dedupeKey });
}

async function recordResolutionAudit(
  db: D1Db,
  organizationId: string,
  resolution: { action: string; metadata: Record<string, unknown> },
): Promise<void> {
  await db.insert(auditLogs).values({
    id: crypto.randomUUID(),
    organizationId,
    actorType: "system",
    action: resolution.action,
    targetType: "email_message",
    targetId: String(resolution.metadata.messageId ?? ""),
    metadata: JSON.stringify(resolution.metadata),
    createdAt: new Date().toISOString(),
  });
}

async function recordSuppressionForResolution(
  db: D1Db,
  message: EmailMessage,
  providerId: string,
  reason: SuppressionReason,
): Promise<void> {
  const toAddresses: string[] = JSON.parse(message.toAddresses) as string[];
  for (const address of toAddresses) {
    await db
      .insert(suppressions)
      .values({
        organizationId: message.organizationId,
        emailAddress: address.trim().toLowerCase(),
        reason,
        sourceProviderId: providerId,
        note: `"${reason}" recorded via ${reason === "bounced" ? "bounce" : "complaint"} probe during reconciliation`,
      })
      .onConflictDoNothing();
  }
}

async function resolveMessageDelivered(
  db: D1Db,
  message: EmailMessage,
  provider: EmailProviderWithHealth,
  now: number,
): Promise<void> {
  // A re-issue replays the *same* email with the original idempotency key —
  // it never delivers twice, so the recorded cost of the email does not
  // change. The message keeps the estimate stored when the original attempt
  // was made.
  const totalCostMicros = message.totalCostMicros;
  await db
    .update(emailMessages)
    .set({
      status: "delivered" as MessageStatus,
      finalProviderId: provider.id,
      totalCostMicros,
      completedAt: new Date(now).toISOString(),
    })
    .where(eq(emailMessages.id, message.id));

  if (!message.isTest) {
    const deliverableRecipients = await fetchDeliverableRecipients(db, message);
    await recordDeliveredEmail(
      db,
      message.organizationId,
      totalCostMicros,
      deliveredRecipientCount(message, deliverableRecipients.length),
      new Date(now),
    );
  }
}

/**
 * Mirrors the engine's cost resolution: an explicit per-connection override
 * wins, the catalog list price is the default, and the adapter's reported
 * cost is the last-resort fallback.
 */
function resolveReissueCostMicros(
  provider: EmailProviderWithHealth,
  resultCostMicros: string | undefined,
): string {
  return resolveEstimatedCostMicros({
    overrideMicros: provider.costOverrideMicros,
    catalogMicros: provider.catalogCostPerEmailMicros,
    adapterMicros: resultCostMicros,
  });
}

async function updateMessageStatus(
  db: D1Db,
  messageId: string,
  status: MessageStatus,
  finalProviderId: string | null,
  now: number,
): Promise<void> {
  await db
    .update(emailMessages)
    .set({ status, finalProviderId, completedAt: new Date(now).toISOString() })
    .where(eq(emailMessages.id, messageId));
}
