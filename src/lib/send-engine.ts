/**
 * Send engine — the core orchestrator for email delivery.
 *
 * This module ties together:
 * - Suppression checking
 * - Routing (provider selection)
 * - Credential decryption
 * - Provider adapter execution
 * - Attempt tracking
 * - Provider health updates
 * - Usage tracking
 *
 * The send engine is called by the API route handler after
 * API key verification and message creation.
 */

import { getDb } from "@/lib/db/db";
import { emailMessages, emailProviders, providerHealth } from "@/lib/db/schema";
import { eq, and, or, isNull } from "drizzle-orm";
import { decryptCredentials } from "@/lib/provider-credentials";
import { getAdapter } from "@/lib/providers";
import { resolveRouting, resolveProviderById } from "@/lib/routing";
import { isCircuitOpen, recordSuccess, recordFailure } from "@/lib/circuit-breaker";
import {
  createSendAttemptInternal,
  updateProviderHealthInternal,
  updateEmailMessageInternal,
  incrementUsageInternal,
  isFromDomainRegistered,
  claimMessageForProcessingInternal,
  getCurrentUsageInternal,
} from "@/lib/services/db";
import {
  buildProviderQuotaWindows,
  describeQuotaDenial,
  releaseProviderQuota,
  reserveProviderQuota,
  type ProviderQuotaReservation,
} from "@/lib/provider-quota";
import { resolveEstimatedCostMicros, scaleEstimatedCostMicros } from "@/lib/provider-cost";
import { withDeliveryMetadata } from "@/lib/message-metadata";
import type { SendResult, EmailProviderWithHealth } from "@/lib/providers/types";
import type { EmailMessage, MessageStatus } from "@/lib/db/schema";
import { parseJson } from "@/lib/crypto";
import { buildSendParams } from "@/lib/send-params";
import { logError, logWarn } from "@/lib/logging";

export interface ProviderFailure {
  providerId: string;
  providerName: string;
  providerSlug: string;
  errorCode: string;
  errorMessage: string;
}

export interface ProcessMessageResult {
  status: string;
  providerId?: string;
  providerSlug?: string;
  providerMessageId?: string;
  costMicros?: string;
  latencyMs?: number;
  error?: string;
  errorCode?: string;
  failures?: ProviderFailure[];
  /**
   * Recipients that were skipped because they were suppressed. The message
   * was delivered to the remaining recipients.
   */
  skippedRecipients?: string[];
}

export interface ProcessMessageOptions {
  /**
   * When set, routing rules are bypassed and this specific email provider
   * is used (used by the dashboard "Test Send" feature). The circuit
   * breaker is also bypassed for a forced provider so the test always runs.
   */
  forceProviderId?: string;
}

const SEND_DEADLINE_MS = 25_000;

type FailureClass = "transient" | "rate_limited" | "permanent_4xx" | "config" | "ambiguous";

/**
 * Provider-reported authorization/account rejections whose HTTP status is
 * NOT recoverable from the error code (adapters surface the response body's
 * plain-text name, dropping the 4xx status). Evidence from the official API
 * error catalogs (retrieved 2026-10-27):
 * - Resend (api-reference/errors): missing_api_key (401), restricted_api_key
 *   (401), invalid_api_key (403), suspended_api_key (403),
 *   invalid_permission (403, OAuth tokens).
 * - Brevo (developers.brevo.com "How it works"): unauthorized (401),
 *   permission_denied (403), reseller_permission_denied (403),
 *   account_under_validation (403).
 * These are provider-configuration problems, not message or provider-health
 * problems: failing over remains correct and the circuit breaker is never
 * punished for them.
 */
const PROVIDER_AUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  "missing_api_key",
  "restricted_api_key",
  "invalid_api_key",
  "suspended_api_key",
  "invalid_permission",
  "unauthorized",
  "permission_denied",
  "reseller_permission_denied",
  "account_under_validation",
]);

/**
 * Provider-reported quota/credit exhaustion with a body-named code:
 * - Resend 429s: daily_quota_exceeded, monthly_quota_exceeded
 *   ("rate_limit_exceeded" already matches the rate-limit heuristic).
 * - Brevo 402: not_enough_credits.
 * Like rate limits these say nothing about provider health — fail over,
 * never punish the breaker.
 */
const PROVIDER_QUOTA_ERROR_CODES: ReadonlySet<string> = new Set([
  "daily_quota_exceeded",
  "monthly_quota_exceeded",
  "not_enough_credits",
]);

/**
 * Classifies a failed send so the engine can react proportionally:
 * - transient (5xx, provider-reported rejections) → counts against the circuit
 *   breaker, fail over (the provider responded, so the message was not accepted)
 * - rate_limited (provider 429, quota/credit exhaustion) → fail over, but
 *   do NOT punish the breaker
 * - permanent_4xx (bad sender, invalid payload) → fail fast, do NOT punish
 *   the breaker (every provider would reject the same message)
 * - config (missing/mismatched credentials, provider auth rejection, missing
 *   adapter) → fail over, do NOT punish the breaker. Auth rejections are
 *   provider-specific: HTTP 401 and the documented body-named auth codes
 *   (see PROVIDER_AUTH_ERROR_CODES) cannot prove anything about other
 *   providers, so failing fast would strand messages they could deliver.
 * - ambiguous (timeout, lost connection, or a 2xx acceptance whose result
 *   could not be confirmed — the request may have reached the provider and
 *   been accepted) → do NOT fail over; record the uncertain outcome as
 *   pending_reconciliation so the recipient never gets a duplicate.
 *   INVALID_RESPONSE is only produced after a 2xx (body lost or expected id
 *   missing — acceptance is confirmed-by-status or unknown, never a
 *   rejection), and an HTTP_2xx failure code (Mailjet) can never prove the
 *   provider rejected the message.
 */
function classifyFailure(errorCode: string | undefined): FailureClass {
  const code = errorCode ?? "";
  if (
    code === "CREDENTIALS_ERROR" ||
    code === "CREDENTIALS_MISSING" ||
    code === "ADAPTER_MISSING"
  ) {
    return "config";
  }
  if (
    code === "TIMEOUT" ||
    code === "REQUEST_FAILED" ||
    code === "INVALID_RESPONSE" ||
    /^HTTP_2\d\d$/.test(code)
  ) {
    return "ambiguous";
  }
  if (code === "HTTP_429" || /rate.?limit/i.test(code) || PROVIDER_QUOTA_ERROR_CODES.has(code)) {
    return "rate_limited";
  }
  if (code === "HTTP_401" || PROVIDER_AUTH_ERROR_CODES.has(code)) {
    return "config";
  }
  if (/^HTTP_4\d\d$/.test(code)) {
    return "permanent_4xx";
  }
  return "transient";
}

/**
 * Processes a queued email message by routing it through the best
 * available provider and tracking the result.
 *
 * @param messageId - The ID of the email message to process
 * @param options - Optional overrides (e.g., force a specific provider)
 * @returns The result of the send attempt
 */
export async function processMessage(
  messageId: string,
  options: ProcessMessageOptions = {},
): Promise<ProcessMessageResult> {
  const db = getDb();

  // 1. Fetch the message
  const message = await fetchMessage(messageId);
  if (!message) {
    throw new Error(`Message ${messageId} not found`);
  }

  // Skip if not in a processable state
  if (message.status !== "queued" && message.status !== "scheduled") {
    return { status: message.status };
  }

  // Skip if scheduled for the future (checked BEFORE claiming so a future
  // message is never left in the "sending" state)
  if (message.scheduledAt && new Date(message.scheduledAt) > new Date()) {
    return { status: "scheduled" };
  }

  // Atomically claim the message (queued/scheduled -> sending). Concurrent
  // retries of the same send (e.g. client timeout + idempotent duplicate)
  // cannot both win the claim, so a message is never sent twice. A message
  // left in "sending" by a crashed invocation is deliberately NOT re-claimed
  // — duplicate protection beats crash-retry for billing integrity.
  const claimed = await claimMessageForProcessingInternal(messageId);
  if (!claimed) {
    return { status: message.status };
  }
  const claimedMessage = claimed;

  // 1.4. Resolve the recipient list. The plan's included volume is counted
  // per recipient, so the number of recipients is needed before the quota
  // check, and the deliverable subset is needed before the provider call.
  const recipients = parseJson<string[]>(claimedMessage.toAddresses, []);
  const recipientCount = recipients.length;

  // 1.5. Check the monthly send volume at execution time (not just at API
  // time). This prevents quota exhaustion between the API call and the actual
  // send execution.
  //
  // The cap is the effective plan's included volume — the same rule the
  // recurring-schedule path applies (src/lib/schedule-execution-checks.ts).
  // It must not be keyed on an unrelated limit: a plan whose recipient-profile
  // cap is unlimited still has a finite included volume, and an organization
  // without a ledger row has sent nothing yet (usage is null → no cap).
  //
  // The unit is the recipient: a message to 50 recipients consumes 50 units
  // of the included volume, because that is what the provider bills and what
  // the plan counts. A send that would cross the cap is rejected as a whole
  // — the message is never partially delivered to fit the remaining volume.
  const usage = await getCurrentUsageInternal(claimedMessage.organizationId);
  const includedVolume = usage?.planIncludedVolume ?? 0;
  const usedVolume = usage?.emailsSent ?? 0;
  if (includedVolume > 0 && usedVolume + recipientCount > includedVolume) {
    // Quota exhausted — mark as failed, do not attempt send
    await updateEmailMessageInternal(messageId, {
      status: "failed",
      completedAt: new Date().toISOString(),
    });
    await createSendAttemptInternal({
      emailMessageId: messageId,
      emailProviderId: null,
      attemptNumber: 1,
      status: "failed",
      errorCode: "QUOTA_EXCEEDED",
      errorMessage: "Monthly send quota exhausted — upgrade your plan to send more emails",
    });
    return {
      status: "failed",
      error: "Monthly send quota exhausted — upgrade your plan to send more emails",
      failures: [
        {
          providerId: "",
          providerName: "ESIray",
          providerSlug: "esiray",
          errorCode: "QUOTA_EXCEEDED",
          errorMessage: "Monthly send quota exhausted — upgrade your plan to send more emails",
        },
      ],
    };
  }

  // 2. Enforce from-domain authorization: the sender address domain must be
  // registered for this organization. Prevents using the platform to send
  // as arbitrary domains (phishing) and prevents provider-side rejections
  // (unverified sender) from punishing healthy providers in the breaker.
  const fromDomainRegistered = await isFromDomainRegistered(
    claimedMessage.organizationId,
    claimedMessage.fromAddress,
  );
  if (!fromDomainRegistered) {
    const fromDomain = claimedMessage.fromAddress.split("@")[1] ?? claimedMessage.fromAddress;
    const errorMessage =
      `Sender domain '${fromDomain}' is not registered for this organization. ` +
      "Register it under Dashboard → Sending Domains before sending.";
    await updateEmailMessageInternal(messageId, {
      status: "failed",
      completedAt: new Date().toISOString(),
    });
    await createSendAttemptInternal({
      emailMessageId: messageId,
      emailProviderId: null,
      attemptNumber: 1,
      status: "failed",
      errorCode: "FROM_DOMAIN_NOT_REGISTERED",
      errorMessage,
    });
    return {
      status: "failed",
      error: errorMessage,
      failures: [
        {
          providerId: "",
          providerName: "ESIray",
          providerSlug: "esiray",
          errorCode: "FROM_DOMAIN_NOT_REGISTERED",
          errorMessage,
        },
      ],
    };
  }

  // 3. Check suppressions
  //
  // A suppressed recipient is skipped, not fatal: the message is delivered to
  // the remaining recipients and the skipped addresses are reported back. Only
  // a message whose every recipient is suppressed fails — there is nobody
  // left to deliver to.
  const suppressed = await checkRecipientSuppression(claimedMessage.organizationId, recipients);
  const suppressedAddresses = new Set(
    suppressed.map((entry) => entry.emailAddress.trim().toLowerCase()),
  );
  const deliverableRecipients = recipients.filter(
    (recipient) => !suppressedAddresses.has(recipient.trim().toLowerCase()),
  );
  const skippedRecipients = recipients.filter((recipient) =>
    suppressedAddresses.has(recipient.trim().toLowerCase()),
  );

  if (skippedRecipients.length > 0) {
    // The skipped addresses are part of the outcome, so they are stored on the
    // message: an idempotent replay then reports exactly what the original
    // response reported.
    await updateEmailMessageInternal(messageId, {
      metadata: JSON.stringify(
        withDeliveryMetadata(parseJson<Record<string, unknown>>(claimedMessage.metadata, {}), {
          skippedRecipients: skippedRecipients.map((recipient) => recipient.trim()),
          recipientCount: deliverableRecipients.length,
        }),
      ),
    });
  }

  if (skippedRecipients.length > 0 && deliverableRecipients.length === 0) {
    // Every recipient is suppressed — nothing can be delivered.
    const suppressedList = suppressed.map((s) => s.emailAddress).join(", ");
    await updateEmailMessageInternal(messageId, {
      status: "failed",
      completedAt: new Date().toISOString(),
    });

    await createSendAttemptInternal({
      emailMessageId: messageId,
      emailProviderId: null, // No provider used (suppressed)
      attemptNumber: 1,
      status: "failed",
      errorCode: "SUPPRESSED",
      errorMessage: `Suppressed recipients: ${suppressedList}`,
    });

    return {
      status: "failed",
      error: `Suppressed addresses: ${suppressedList}`,
      skippedRecipients: skippedRecipients.map((recipient) => recipient.trim()),
    };
  }

  // 4. Resolve routing
  const fromAddress = claimedMessage.fromAddress;
  const tag = claimedMessage.tag;
  // A provider pinned on the message wins over routing. This is what makes a
  // provider override survive until the actual send: immediate sends pass it
  // as an option, while scheduled sends carry it on the message row because
  // the jobs Worker performs the delivery in a later invocation.
  const pinnedProviderId = options.forceProviderId ?? claimedMessage.emailProviderId ?? undefined;
  const skipCircuitCheck = pinnedProviderId !== undefined;

  let providers: EmailProviderWithHealth[];
  let pinnedProviderDisabled = false;
  if (pinnedProviderId) {
    const forced = await resolveProviderById(claimedMessage.organizationId, pinnedProviderId);
    if (forced && !forced.isEnabled) {
      // A provider the organization disabled must not be used, not even when
      // it was pinned before it was disabled.
      pinnedProviderDisabled = true;
      providers = [];
    } else {
      providers = forced ? [forced] : [];
    }
  } else {
    try {
      providers = await resolveRouting(claimedMessage.organizationId, {
        fromAddress,
        tag,
      });
    } catch (error) {
      logError("send-engine.routing_failed", error, { messageId });
      providers = [];
    }
  }

  if (providers.length === 0) {
    // No providers available
    const noProviderError =
      pinnedProviderId !== undefined
        ? pinnedProviderDisabled
          ? "The selected email provider is disabled"
          : "Email provider not found in this organization"
        : "No email providers available — add or enable a provider, or wait for open circuits to close";

    await updateEmailMessageInternal(messageId, {
      status: "all_providers_failed",
      completedAt: new Date().toISOString(),
    });

    return { status: "all_providers_failed", error: noProviderError };
  }

  // 5. Try each provider in order, bounded by an overall deadline so the
  // synchronous /api/v1/send request cannot hang for providers.length × 10s.
  const deadline = Date.now() + SEND_DEADLINE_MS;
  const failures: ProviderFailure[] = [];
  let attemptsRecorded = 0;
  let messageStatus: MessageStatus = "all_providers_failed";
  let finalProviderId: string | undefined;
  let finalProviderSlug: string | undefined;
  let providerMessageId: string | undefined;
  // The estimated cost of the email itself: the successful attempt's cost, or
  // the ambiguous attempt's cost (it may already have been accepted). Failed
  // attempts keep their own estimate on `send_attempts.cost_micros` only.
  let estimatedCostMicros = "0";
  let totalLatency = 0;

  for (let i = 0; i < providers.length; i++) {
    const provider = providers[i];
    if (!provider) continue;
    if (i > 0 && Date.now() > deadline) {
      failures.push(
        toProviderFailure(
          provider,
          "SEND_DEADLINE_EXCEEDED",
          "Overall send deadline exceeded — remaining providers skipped",
        ),
      );
      continue;
    }
    const startTime = Date.now();

    // Check circuit breaker (skipped for forced providers — manual tests
    // should always attempt so the user can see the real provider response)
    if (!skipCircuitCheck && provider.health && isCircuitOpen(provider.health)) {
      logWarn("send-engine.circuit_open", {
        providerId: provider.id,
        providerSlug: provider.providerSlug,
      });
      failures.push(
        toProviderFailure(
          provider,
          "CIRCUIT_OPEN",
          "Circuit breaker is open — provider temporarily skipped after repeated failures",
        ),
      );
      continue;
    }

    // Decrypt credentials
    let credentials: Record<string, string>;
    try {
      credentials = await decryptCredentials(provider.encryptedCredentials);
    } catch (error) {
      logError("send-engine.credentials_decrypt_failed", error, { providerId: provider.id });
      // Record the attempt; configuration errors never count against the
      // circuit breaker (recordFailure is intentionally not called).
      await handleProviderFailure(
        provider,
        error instanceof Error ? error : new Error("Credential decryption failed"),
        startTime,
        messageId,
        i + 1,
        "CREDENTIALS_ERROR",
      );
      attemptsRecorded += 1;
      const decryptMessage =
        error instanceof Error ? error.message : "Credential decryption failed";
      failures.push(toProviderFailure(provider, "CREDENTIALS_ERROR", decryptMessage));
      totalLatency += Date.now() - startTime;
      continue;
    }

    // Get adapter
    const adapter = getAdapter(provider.providerSlug);
    if (!adapter) {
      logError("send-engine.adapter_missing", new Error("No adapter registered"), {
        providerId: provider.id,
        providerSlug: provider.providerSlug,
      });
      await handleProviderFailure(
        provider,
        new Error(`No adapter for provider: ${provider.providerSlug}`),
        startTime,
        messageId,
        i + 1,
        "ADAPTER_MISSING",
      );
      attemptsRecorded += 1;
      failures.push(
        toProviderFailure(
          provider,
          "ADAPTER_MISSING",
          `No adapter registered for provider "${provider.providerSlug}"`,
        ),
      );
      totalLatency += Date.now() - startTime;
      continue;
    }

    // Reserve this connection's send quota before the attempt. The counter is
    // keyed by connection + UTC day / UTC month and incremented atomically, so
    // concurrent sends can never exceed the limit; a definite failure releases
    // the reservation again (an ambiguous outcome keeps it — the email may
    // already have been accepted by the provider).
    const quotaWindows = buildProviderQuotaWindows({
      organizationId: claimedMessage.organizationId,
      providerId: provider.id,
      dailyLimit: provider.dailyLimit,
      monthlyLimit: provider.monthlyLimit,
    });
    const unlimited = quotaWindows.day === null && quotaWindows.month === null;
    const reservation: ProviderQuotaReservation = unlimited
      ? { allowed: true, windows: [] }
      : await reserveProviderQuota(db, quotaWindows);
    if (!reservation.allowed) {
      logWarn("send-engine.provider_limit_reached", { providerId: provider.id });
      failures.push(
        toProviderFailure(
          provider,
          "PROVIDER_LIMIT_REACHED",
          describeQuotaDenial(provider.displayName, reservation),
        ),
      );
      continue;
    }

    // Build send params — suppressed recipients are not part of the payload.
    const sendParams = buildSendParams(claimedMessage, provider, deliverableRecipients);

    // Send via adapter
    let result: SendResult;
    try {
      result = await adapter.send(sendParams, credentials);
    } catch (error) {
      logError("send-engine.adapter_threw", error, {
        providerId: provider.id,
        providerSlug: provider.providerSlug,
      });
      result = {
        success: false,
        errorCode: "ADAPTER_ERROR",
        errorMessage: error instanceof Error ? error.message : "Unknown error",
      };
    }

    const latencyMs = Date.now() - startTime;
    totalLatency += latencyMs;

    // Providers bill per recipient, so the estimate for one attempt covers
    // every recipient the message was addressed to.
    const attemptCostMicros = scaleEstimatedCostMicros(
      resolveAttemptCost(provider, result),
      deliverableRecipients.length,
    );

    const failureClass = classifyFailure(result.errorCode);

    // Record attempt. Ambiguous outcomes (timeout / lost connection) are
    // recorded with the dedicated "timeout" status — the provider may or may
    // not have accepted the message, and no later attempt can confirm it.
    await createSendAttemptInternal({
      emailMessageId: messageId,
      emailProviderId: provider.id,
      attemptNumber: i + 1,
      status: result.success ? "success" : failureClass === "ambiguous" ? "timeout" : "failed",
      providerMessageId: result.providerMessageId,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      latencyMs,
      costMicros: attemptCostMicros,
    });
    attemptsRecorded += 1;

    if (result.success) {
      // Update provider health
      await updateProviderHealthInternal(provider.id, recordSuccess());

      messageStatus = "delivered";
      finalProviderId = provider.id;
      finalProviderSlug = provider.providerSlug;
      providerMessageId = result.providerMessageId;
      estimatedCostMicros = attemptCostMicros;

      break; // Success, stop trying other providers
    }

    const failure = toProviderFailure(
      provider,
      result.errorCode ?? "UNKNOWN_ERROR",
      result.errorMessage ?? "Provider rejected the message",
    );

    if (failureClass === "transient" || failureClass === "ambiguous") {
      const previousStatus = provider.health?.status ?? "healthy";
      const healthUpdate = recordFailure(provider.health ?? null);
      await updateProviderHealthInternal(provider.id, healthUpdate);
      if (healthUpdate.status === "down" && previousStatus !== "down") {
        try {
          const { buildProviderDownPayload, publishEmailEvent } =
            await import("@/lib/webhooks/fan-out");
          const payload = await buildProviderDownPayload({
            organizationId: claimedMessage.organizationId,
            providerId: provider.id,
            providerSlug: provider.providerSlug,
            status: healthUpdate.status,
            consecutiveFailures: healthUpdate.consecutiveFailures,
            circuitOpenUntil: healthUpdate.circuitOpenUntil,
            occurredAt: new Date().toISOString(),
          });
          await publishEmailEvent(payload);
        } catch (error) {
          logError("send-engine.provider_down_publish_failed", error, {
            providerId: provider.id,
          });
        }
      }
    }
    // rate_limited / permanent_4xx / config: the attempt is recorded, but the
    // circuit breaker is not punished — a provider being rate-limited, a
    // provider reporting an auth failure, or a message being universally
    // invalid says nothing about provider delivery health.

    // The provider provably did not accept this email, so the reservation is
    // handed back. Ambiguous outcomes keep it: the provider may already have
    // accepted (and billed) the email, and failing over is not attempted.
    if (failureClass !== "ambiguous") {
      await releaseProviderQuota(db, reservation.windows);
    }

    failures.push(failure);

    if (failureClass === "ambiguous") {
      // The provider may have already accepted the message — its outcome is
      // unknown. Retrying on another provider risks a duplicate delivery, so
      // stop here and leave the message in an explicit uncertain state. The
      // attempt's estimate is kept because the email may have been delivered.
      messageStatus = "pending_reconciliation";
      estimatedCostMicros = attemptCostMicros;
      break;
    }

    if (failureClass === "permanent_4xx") {
      // Every remaining provider would reject this message the same way
      // (unverified sender, invalid payload) — fail fast instead of burning
      // the remaining providers and request time.
      break;
    }
  }

  // 6. Update message with final status
  await updateEmailMessageInternal(messageId, {
    status: messageStatus,
    finalProviderId: finalProviderId ?? null,
    attemptCount: attemptsRecorded,
    totalCostMicros: estimatedCostMicros,
    completedAt: new Date().toISOString(),
  });

  // 7. Increment usage (only for real, successfully delivered sends —
  // dashboard test sends are marked isTest and are never billed).
  //
  // The plan's included volume is counted per recipient, so a delivery to N
  // recipients books N units and the cost of those N deliveries.
  if (messageStatus === "delivered" && finalProviderId && !claimedMessage.isTest) {
    await incrementUsageInternal(
      claimedMessage.organizationId,
      estimatedCostMicros,
      deliverableRecipients.length,
    );
  }

  const failureSummary =
    messageStatus === "all_providers_failed"
      ? summarizeFailures(failures)
      : messageStatus === "pending_reconciliation"
        ? summarizeUnknownOutcome(failures)
        : undefined;

  return {
    status: messageStatus,
    providerId: finalProviderId,
    providerSlug: finalProviderSlug,
    providerMessageId: providerMessageId,
    costMicros: estimatedCostMicros,
    latencyMs: totalLatency,
    error: failureSummary,
    errorCode: providerLimitExhaustionCode(messageStatus, failures),
    failures: failures.length > 0 ? failures : undefined,
    skippedRecipients:
      skippedRecipients.length > 0 ? skippedRecipients.map((r) => r.trim()) : undefined,
  };
}

/**
 * Reports a distinct machine-readable failure code when every candidate
 * connection was skipped solely because it had reached a configured send
 * limit — the actionable cause is the limit, not a transport error. Any other
 * failure keeps the generic per-failure codes in `failures`.
 *
 * Exported so an idempotent replay can rebuild the same code from the stored
 * attempts: the replay must answer exactly what the original response did.
 */
export function providerLimitExhaustionCode(
  messageStatus: MessageStatus,
  failures: ReadonlyArray<{ errorCode: string }>,
): string | undefined {
  if (messageStatus !== "all_providers_failed" || failures.length === 0) {
    return undefined;
  }

  const quotaOnly = failures.every((failure) => failure.errorCode === "PROVIDER_LIMIT_REACHED");
  return quotaOnly ? "PROVIDER_LIMIT_REACHED" : undefined;
}

/**
 * Builds a compact, human-readable summary of why every provider failed.
 * Example: 'All providers failed — resend (Resend Prod): application_error — HTTP 401: Unauthenticated'
 */
function summarizeFailures(failures: ProviderFailure[]): string | undefined {
  if (failures.length === 0) {
    return undefined;
  }

  const details = failures
    .map(
      (failure) =>
        `${failure.providerSlug} (${failure.providerName}): ${failure.errorCode} — ${failure.errorMessage}`,
    )
    .join("; ");

  return `All providers failed — ${details}`;
}

/**
 * Builds a human-readable summary for an ambiguous outcome: the provider's
 * response was lost before the result could be confirmed, so the message may
 * or may not have been sent and later providers were deliberately not tried.
 */
function summarizeUnknownOutcome(failures: ProviderFailure[]): string | undefined {
  if (failures.length === 0) {
    return undefined;
  }

  const details = failures
    .map(
      (failure) =>
        `${failure.providerSlug} (${failure.providerName}): ${failure.errorCode} — ${failure.errorMessage}`,
    )
    .join("; ");

  return `Send outcome unknown — ${details}. The provider result could not be confirmed, so remaining providers were not attempted to avoid a possible duplicate delivery.`;
}

/**
 * Builds a failure record describing why a single provider could not deliver.
 */
function toProviderFailure(
  provider: EmailProviderWithHealth,
  errorCode: string,
  errorMessage: string,
): ProviderFailure {
  return {
    providerId: provider.id,
    providerName: provider.displayName,
    providerSlug: provider.providerSlug,
    errorCode,
    errorMessage,
  };
}

/**
 * Determines the estimated cost of a send attempt: an explicit per-connection
 * override wins, the catalog list price is the default, and the adapter's own
 * constant is the last-resort fallback. `"0"` means "no price known" and is
 * never presented as a price.
 */
function resolveAttemptCost(provider: EmailProviderWithHealth, result: SendResult): string {
  return resolveEstimatedCostMicros({
    overrideMicros: provider.costOverrideMicros,
    catalogMicros: provider.catalogCostPerEmailMicros,
    adapterMicros: result.costMicros,
  });
}

/**
 * Fetches a message by ID with its provider connection info.
 */
async function fetchMessage(messageId: string): Promise<EmailMessage | null> {
  const db = getDb();
  const [message] = await db
    .select()
    .from(emailMessages)
    .where(eq(emailMessages.id, messageId))
    .limit(1);

  return message || null;
}

/**
 * Checks if any recipients are on the suppression list.
 */
async function checkRecipientSuppression(
  organizationId: string,
  recipients: string[],
): Promise<{ emailAddress: string; reason: string }[]> {
  // Import here to avoid circular dependency at module load time
  const { checkSuppressions } = await import("@/lib/services/db");
  return checkSuppressions(organizationId, recipients);
}

/**
 * Records a provider attempt for pre-send failures (decrypt errors, missing
 * adapter). Configuration errors are intentionally NOT counted against the
 * circuit breaker — a misconfigured provider is unhealthy by configuration,
 * not by delivery behavior, and punishing the breaker would mask it behind
 * "circuit open" instead of surfacing the real error.
 */
async function handleProviderFailure(
  provider: EmailProviderWithHealth,
  error: Error,
  startTime: number,
  messageId: string,
  attemptNumber: number,
  errorCode: string,
): Promise<void> {
  const latencyMs = Date.now() - startTime;

  await createSendAttemptInternal({
    emailMessageId: messageId,
    emailProviderId: provider.id,
    attemptNumber,
    status: "failed",
    errorCode,
    errorMessage: error.message,
    latencyMs,
    costMicros: "0",
  });
}
