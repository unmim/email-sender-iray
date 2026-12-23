/**
 * Provider-agnostic AI generation orchestrator.
 *
 * Responsibilities, in order:
 * 1. Validate the configured provider/model targets against the catalog.
 * 2. Apply the built-in kill switch and the server-side quota boundary before
 *    any provider is contacted (one plan/spacing charge per logical request).
 * 3. Walk the explicit failover chain, resolving each target's credentials.
 * 4. Normalize the result and record a safe per-attempt trail for auditing.
 *
 * It never sends email and never stores prompts or credentials.
 */

import { and, eq, inArray } from "drizzle-orm";
import type { D1Db } from "../db/d1-client";
import { aiProviderKeys } from "../db/schema";
import { decrypt } from "../encryption";
import { getOrgPlanLimitsWithDb } from "../plan-limits";
import { AI_MAX_OUTPUT_TOKENS } from "./config";
import { AI_PROVIDER_BUILTIN, aiModelSupportsImages, requiresOwnAiCredentials } from "./catalog";
import {
  computeBackoffMs,
  delay,
  hasGenerationBudgetRemaining,
  isFailoverEligible,
  resolveAiTargets,
  shouldStopForRetryAfter,
  type AiTarget,
} from "./failover";
import { isBuiltinAiDisabled } from "./kill-switch";
import {
  consumeBuiltinGlobalAllowance,
  consumeBuiltinImageAllowance,
  enforceAiQuota,
} from "./quota";
import { getAiAdapter } from "./registry";
import {
  AiGenerationError,
  AiProviderError,
  type AiAttempt,
  type AiChatMessage,
  type AiGenerationResult,
} from "./types";
import type { AiImageAttachment } from "@/lib/attachments/types";
import {
  MAX_ATTACHMENTS_PER_REQUEST,
  MAX_ATTACHMENT_BYTES_PER_REQUEST,
} from "@/lib/attachments/config";

export interface AiGenerationRequest {
  organizationId: string;
  primary: AiTarget;
  fallbacks?: readonly AiTarget[];
  messages: AiChatMessage[];
  maxOutputTokens?: number;
  /** Image attachments (Phase FB). They are only sent to a target that may
   * legally receive them — see `planAttachmentsForTarget`. */
  attachments?: readonly AiImageAttachment[];
  /** Throws `AiProviderError("MALFORMED")` when the output contract fails. */
  validateOutput?: (text: string) => void;
}

export interface AiGenerationOutcome {
  result: AiGenerationResult;
  attempts: AiAttempt[];
  fallbackUsed: boolean;
  /** Number of image attachments actually sent to the provider. */
  attachmentCount: number;
}

async function loadEncryptedCredentials(
  db: D1Db,
  organizationId: string,
  providers: string[],
): Promise<Map<string, string>> {
  if (providers.length === 0) return new Map();
  const rows = await db
    .select({
      provider: aiProviderKeys.provider,
      encryptedApiKey: aiProviderKeys.encryptedApiKey,
    })
    .from(aiProviderKeys)
    .where(
      and(
        eq(aiProviderKeys.organizationId, organizationId),
        inArray(aiProviderKeys.provider, providers),
      ),
    );
  return new Map(rows.map((row) => [row.provider, row.encryptedApiKey]));
}

function killSwitchError(): AiGenerationError {
  return new AiGenerationError(
    "KILL_SWITCH",
    "The built-in AI provider is temporarily paused by the operator. You can still use a personal API key or compose manually.",
  );
}

type AttachmentPlan =
  | { status: "ok"; attachments: AiImageAttachment[] }
  | { status: "skipped"; reason: "capability" | "consent" };

/**
 * Decides whether a target may receive the selected attachments.
 *
 * A target is skipped (never silently degraded) when the model cannot read
 * images or when the organization never authorized that provider for one of
 * the files. Skipping is not a failure: it neither consumes a failover
 * attempt nor masks a provider error.
 */
function planAttachmentsForTarget(
  target: AiTarget,
  attachments: readonly AiImageAttachment[],
): AttachmentPlan {
  if (attachments.length === 0) return { status: "ok", attachments: [] };
  if (!aiModelSupportsImages(target.provider, target.model)) {
    return { status: "skipped", reason: "capability" };
  }
  const permitted = attachments.every((attachment) =>
    attachment.allowedProviders.includes(target.provider),
  );
  if (!permitted) return { status: "skipped", reason: "consent" };
  return { status: "ok", attachments: [...attachments] };
}

function assertAttachmentLimits(attachments: readonly AiImageAttachment[]): void {
  if (attachments.length === 0) return;
  if (attachments.length > MAX_ATTACHMENTS_PER_REQUEST) {
    throw new AiGenerationError(
      "INVALID_CONFIG",
      `At most ${MAX_ATTACHMENTS_PER_REQUEST} images can be attached to one AI request`,
    );
  }
  const totalBytes = attachments.reduce((sum, attachment) => sum + attachment.byteSize, 0);
  if (totalBytes > MAX_ATTACHMENT_BYTES_PER_REQUEST) {
    throw new AiGenerationError(
      "INVALID_CONFIG",
      "The selected images are too large to send in one AI request",
    );
  }
}

async function resolveApiKey(
  adapterDisplayName: string,
  provider: string,
  credentials: Map<string, string>,
): Promise<string | undefined> {
  if (!requiresOwnAiCredentials(provider)) return undefined;
  const encrypted = credentials.get(provider);
  if (!encrypted) {
    throw new AiGenerationError(
      "PERSONAL_KEY_MISSING",
      `No personal API key is stored for ${adapterDisplayName}. Add one in Settings → AI assistant.`,
    );
  }
  try {
    return await decrypt(encrypted);
  } catch {
    throw new AiGenerationError(
      "PERSONAL_KEY_MISSING",
      `The stored API key for ${adapterDisplayName} could not be decrypted. Save it again in Settings → AI assistant.`,
    );
  }
}

export async function generateAiText(
  db: D1Db,
  request: AiGenerationRequest,
): Promise<AiGenerationOutcome> {
  const targets = resolveAiTargets(request.primary, request.fallbacks ?? []);
  const startedAt = Date.now();

  if (request.primary.provider === AI_PROVIDER_BUILTIN && (await isBuiltinAiDisabled())) {
    throw killSwitchError();
  }

  const limits = await getOrgPlanLimitsWithDb(db, request.organizationId);
  await enforceAiQuota({
    organizationId: request.organizationId,
    provider: request.primary.provider,
    planDailyLimit: limits.aiRequestsPerDay,
  });

  const credentials = await loadEncryptedCredentials(
    db,
    request.organizationId,
    targets
      .filter((target) => requiresOwnAiCredentials(target.provider))
      .map((target) => target.provider),
  );

  const attempts: AiAttempt[] = [];
  const maxOutputTokens = request.maxOutputTokens ?? AI_MAX_OUTPUT_TOKENS;
  const requestedAttachments = request.attachments ?? [];
  assertAttachmentLimits(requestedAttachments);
  let builtinAllowanceConsumed = request.primary.provider === AI_PROVIDER_BUILTIN;
  let imageAllowanceConsumed = false;
  let lastError: AiProviderError | null = null;
  let eligibleTargetSeen = false;

  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index];
    if (!target) break;
    if (!hasGenerationBudgetRemaining(startedAt)) break;

    const attachmentPlan = planAttachmentsForTarget(target, requestedAttachments);
    if (attachmentPlan.status === "skipped") {
      attempts.push({
        provider: target.provider,
        model: target.model,
        outcome: "skipped",
        code: null,
        latencyMs: 0,
      });
      continue;
    }
    eligibleTargetSeen = true;

    const attemptStartedAt = Date.now();

    try {
      const adapter = getAiAdapter(target.provider);
      if (!adapter) {
        throw new AiGenerationError(
          "INVALID_CONFIG",
          `The AI provider "${target.provider}" is not supported.`,
        );
      }
      if (target.provider === AI_PROVIDER_BUILTIN) {
        if (await isBuiltinAiDisabled()) throw killSwitchError();
        if (!builtinAllowanceConsumed) {
          await consumeBuiltinGlobalAllowance();
          builtinAllowanceConsumed = true;
        }
        if (attachmentPlan.attachments.length > 0 && !imageAllowanceConsumed) {
          await consumeBuiltinImageAllowance();
          imageAllowanceConsumed = true;
        }
      }

      const apiKey = await resolveApiKey(adapter.displayName, target.provider, credentials);
      const result = await adapter.generateText(
        {
          model: target.model,
          messages: request.messages,
          maxOutputTokens,
          ...(attachmentPlan.attachments.length > 0
            ? { attachments: attachmentPlan.attachments }
            : {}),
        },
        apiKey ? { apiKey } : undefined,
      );
      request.validateOutput?.(result.text);

      attempts.push({
        provider: target.provider,
        model: target.model,
        outcome: "succeeded",
        code: null,
        latencyMs: Date.now() - attemptStartedAt,
      });
      return {
        result,
        attempts,
        fallbackUsed: index > 0,
        attachmentCount: attachmentPlan.attachments.length,
      };
    } catch (error) {
      if (error instanceof AiGenerationError) throw error;
      if (!(error instanceof AiProviderError)) {
        attempts.push({
          provider: target.provider,
          model: target.model,
          outcome: "failed",
          code: null,
          latencyMs: Date.now() - attemptStartedAt,
        });
        throw error;
      }

      lastError = error;
      attempts.push({
        provider: target.provider,
        model: target.model,
        outcome: "failed",
        code: error.code,
        latencyMs: Date.now() - attemptStartedAt,
      });

      const hasNextTarget = index < targets.length - 1;
      if (!hasNextTarget || !isFailoverEligible(error.code)) throw error;
      if (shouldStopForRetryAfter(error.retryAfterSeconds)) throw error;
      if (!hasGenerationBudgetRemaining(startedAt)) throw error;
      await delay(computeBackoffMs(index, error.retryAfterSeconds));
    }
  }

  if (!eligibleTargetSeen && requestedAttachments.length > 0) {
    throw new AiGenerationError(
      "INVALID_CONFIG",
      "No configured AI provider is allowed to receive the selected attachments",
    );
  }

  throw lastError ?? new AiProviderError("UNAVAILABLE", "No AI provider attempt could be made");
}

/**
 * Safe audit metadata for a finished generation. Contains provider/model ids,
 * attempt outcomes, and error *codes* — never prompts, drafts, keys, or file
 * names.
 */
export function buildAiAuditMetadata(outcome: AiGenerationOutcome): Record<string, unknown> {
  return {
    provider: outcome.result.provider,
    model: outcome.result.model,
    attemptCount: outcome.attempts.length,
    fallbackUsed: outcome.fallbackUsed,
    ...(outcome.attachmentCount > 0 ? { attachmentCount: outcome.attachmentCount } : {}),
    attempts: outcome.attempts.map((attempt) => ({
      provider: attempt.provider,
      model: attempt.model,
      outcome: attempt.outcome,
      code: attempt.code,
    })),
  };
}
