/**
 * Execution engine for AI-assisted scheduled automation.
 *
 * Runs inside the jobs Worker (cron) and inside the dashboard approval
 * action. It is deliberately free of React and uses relative imports only.
 *
 * Safety model (the code is the policy, not the prompt):
 * - The model may only produce a subject and a body. It never chooses the
 *   recipients, the sender, the provider, or the schedule.
 * - Every gate — organization policy, profile allowlist, plan entitlement,
 *   send quota, suppression, from-domain, provider credentials, approval —
 *   is re-verified at execution time, not trusted from the configuration.
 * - A generation failure never results in a send: the occurrence is recorded
 *   as failed and stays visible in the run history.
 * - The generated content goes through the normal send pipeline (message
 *   row → send engine → routing, circuit breaker, usage ledger).
 */

import { and, eq, sql } from "drizzle-orm";
import type { D1Db } from "../db/d1-client";
import {
  aiSettings,
  emailMessages,
  emailSchedules,
  organizations,
  recipientProfiles,
  type EmailSchedule,
} from "../db/schema";
import { AI_PROVIDER_BUILTIN, getDefaultAiModel } from "./catalog";
import { generateAiText, buildAiAuditMetadata } from "./generation";
import type { AiGenerationOutcome } from "./generation";
import { buildAutomationPrompt, buildSelectedContext } from "./prompts";
import { parseGeneratedDraft } from "./output-validation";
import { normalizeAiConversation } from "./conversation";
import { parseAiModelTargets, parseAllowedProfileIds } from "./settings";
import type { AiTarget } from "./failover";
import { AiGenerationError, AiProviderError } from "./types";
import { AiQuotaError } from "./quota";
import { processMessage } from "../send-engine";
import { renderEmailContent, resolveEmailTemplate } from "../email-content";
import { createAuditLogInternal } from "../services/db";
import {
  parseContextFields,
  resolveAutomationPolicy,
  type AutomationPolicy,
} from "./automation-policy";
import type { ProfileContextKey } from "./prompts";
import { findPendingExecution, insertExecution, updateExecutionStatus } from "./automation-records";

export type AiAutomationOutcome =
  "sent" | "pending_approval" | "failed" | "skipped" | "pending_reconciliation";

export interface AiAutomationRunResult {
  outcome: AiAutomationOutcome;
  executionId: string | null;
  error: string | null;
}

/**
 * Message idempotency key for one occurrence.
 *
 * The cron and the approval action both derive the key from the schedule and
 * the occurrence instant, so an occurrence can never produce two messages —
 * not even when a human approval races a retried cron tick.
 */
export function automationIdempotencyKey(scheduleId: string, occurrenceAt: string): string {
  return `ai_${scheduleId}_${occurrenceAt}`;
}

interface AutomationPreconditions {
  policy: AutomationPolicy;
  provider: string;
  model: string;
  fallbacks: AiTarget[];
  profile: typeof recipientProfiles.$inferSelect;
  contextFields: ProfileContextKey[];
}

interface GeneratedContent {
  subject: string;
  body: string;
}

type GenerateContentResult =
  | { ok: true; content: GeneratedContent; outcome: AiGenerationOutcome }
  | { ok: false; error: string };

/**
 * Runs one occurrence of an AI-assisted schedule.
 *
 * `occurrenceAt` is the instant the occurrence was due — together with the
 * schedule id it is the idempotency key.
 */
export async function runAiAutomationOccurrence(
  db: D1Db,
  schedule: EmailSchedule,
  occurrenceAt: string,
): Promise<AiAutomationRunResult> {
  const contextFields = parseContextFields(schedule.aiContextFields);

  const pending = await findPendingExecution(db, schedule.id);
  if (pending) {
    const message = "An earlier occurrence is still waiting for approval.";
    await insertExecution(db, {
      organizationId: schedule.organizationId,
      scheduleId: schedule.id,
      occurrenceAt,
      status: "skipped",
      contextFields,
      error: message,
    });
    return { outcome: "skipped", executionId: null, error: message };
  }

  const execution = await insertExecution(db, {
    organizationId: schedule.organizationId,
    scheduleId: schedule.id,
    occurrenceAt,
    status: "generating",
    contextFields,
  });
  if (!execution) {
    return {
      outcome: "skipped",
      executionId: null,
      error: "This occurrence was already processed.",
    };
  }

  const preconditions = await verifyPreconditions(db, schedule);
  if (!preconditions) {
    return failExecution(db, execution.id, "The AI automation is no longer configured correctly.");
  }

  if (preconditions.policy.delivery === "blocked") {
    return failExecution(
      db,
      execution.id,
      preconditions.policy.reason ?? "AI is not available for this automation.",
    );
  }

  const generated = await generateContent(db, schedule, preconditions);
  if (!generated.ok) {
    return failExecution(db, execution.id, generated.error);
  }

  if (preconditions.policy.delivery === "approval") {
    await updateExecutionStatus(db, execution.id, "pending_approval", {
      subject: generated.content.subject,
      body: generated.content.body,
      aiProvider: generated.outcome.result.provider,
      aiModel: generated.outcome.result.model,
    });
    await recordAutomationAudit(
      schedule,
      execution.id,
      "ai_automation.occurrence_awaiting_approval",
      {
        contextFields: preconditions.contextFields,
        ...buildAiAuditMetadata(generated.outcome),
      },
    );
    await recordAutomationOutcome(
      db,
      schedule.id,
      "skipped",
      "Waiting for approval before sending.",
    );
    return { outcome: "pending_approval", executionId: execution.id, error: null };
  }

  const delivery = await deliverGeneratedContent(db, schedule, generated.content, {
    occurrenceAt,
    idempotencyKey: automationIdempotencyKey(schedule.id, occurrenceAt),
  });

  await updateExecutionStatus(db, execution.id, delivery.status, {
    messageId: delivery.messageId,
    error: delivery.error,
    aiProvider: generated.outcome.result.provider,
    aiModel: generated.outcome.result.model,
  });

  await recordAutomationAudit(schedule, execution.id, "ai_automation.occurrence_sent", {
    contextFields: preconditions.contextFields,
    messageId: delivery.messageId,
    ...buildAiAuditMetadata(generated.outcome),
  });

  return {
    outcome: delivery.status,
    executionId: execution.id,
    error: delivery.error,
  };
}

/**
 * Re-verifies every gate that decides whether AI may run for this schedule.
 *
 * Returns `null` when the automation is misconfigured (the caller records a
 * failure), or a `blocked` policy when an organization-level gate refuses
 * the occurrence.
 *
 * The schedule's provider override is provider-only, so the model is resolved
 * here: an override uses that provider's default model, and fallbacks that
 * duplicate the primary provider are dropped (a fallback is never the same
 * provider that just failed to serve the request).
 */
async function verifyPreconditions(
  db: D1Db,
  schedule: EmailSchedule,
): Promise<AutomationPreconditions | null> {
  if (!schedule.recipientProfileId) return null;

  const [settings] = await db
    .select({
      mode: aiSettings.mode,
      provider: aiSettings.provider,
      model: aiSettings.model,
      fallbackModels: aiSettings.fallbackModels,
      allowedProfileIds: aiSettings.allowedProfileIds,
    })
    .from(aiSettings)
    .where(eq(aiSettings.organizationId, schedule.organizationId))
    .limit(1);

  const [profile] = await db
    .select()
    .from(recipientProfiles)
    .where(
      and(
        eq(recipientProfiles.id, schedule.recipientProfileId),
        eq(recipientProfiles.organizationId, schedule.organizationId),
      ),
    )
    .limit(1);
  if (!profile) return null;

  const policy = resolveAutomationPolicy({
    aiEnabled: schedule.aiEnabled === true,
    aiMode: schedule.aiMode,
    organizationMode: settings?.mode ?? "disabled",
    profileAllowed: parseAllowedProfileIds(settings?.allowedProfileIds ?? null).includes(
      profile.id,
    ),
  });

  const orgProvider = settings?.provider ?? AI_PROVIDER_BUILTIN;
  const overrideProvider = schedule.aiProvider;
  const provider = overrideProvider ?? orgProvider;
  const model =
    overrideProvider && overrideProvider !== orgProvider
      ? (getDefaultAiModel(provider) ?? "")
      : (settings?.model ?? getDefaultAiModel(provider) ?? "");
  if (!model) return null;

  const fallbacks = parseAiModelTargets(settings?.fallbackModels ?? null).filter(
    (target) => target.provider !== provider,
  );

  const contextFields = parseContextFields(schedule.aiContextFields);
  if (contextFields.length === 0) return null;

  return { policy, provider, model, fallbacks, profile, contextFields };
}

/**
 * Normalizes an orchestration failure into the reason shown in the run
 * history. Quota, configuration, credential and provider failures already
 * carry user-safe messages; anything else is reported generically.
 */
function describeGenerationFailure(error: unknown): string {
  if (
    error instanceof AiQuotaError ||
    error instanceof AiGenerationError ||
    error instanceof AiProviderError
  ) {
    return error.message;
  }
  return "The AI provider returned an unusable response.";
}

async function generateContent(
  db: D1Db,
  schedule: EmailSchedule,
  preconditions: AutomationPreconditions,
): Promise<GenerateContentResult> {
  const context = buildSelectedContext(
    {
      name: preconditions.profile.name,
      purpose: preconditions.profile.purpose,
      preferences: preconditions.profile.preferences,
      tone: preconditions.profile.tone,
      instructions: preconditions.profile.instructions,
    },
    preconditions.contextFields,
  );

  const { systemPrompt, prompt } = buildAutomationPrompt({
    context,
    userInstruction: schedule.aiInstruction ?? "",
    subjectHint: schedule.subject,
  });

  const messages = normalizeAiConversation({ systemPrompt, userPrompt: prompt });

  try {
    const outcome = await generateAiText(db, {
      organizationId: schedule.organizationId,
      primary: { provider: preconditions.provider, model: preconditions.model },
      fallbacks: preconditions.fallbacks,
      messages,
      validateOutput: (text) => {
        parseGeneratedDraft(text);
      },
    });
    const draft = parseGeneratedDraft(outcome.result.text);
    return {
      ok: true,
      content: { subject: draft.subject, body: draft.body },
      outcome,
    };
  } catch (error) {
    return { ok: false, error: describeGenerationFailure(error) };
  }
}

export interface AiDeliveryResult {
  status: "sent" | "failed" | "pending_reconciliation";
  messageId: string | null;
  error: string | null;
}

/**
 * Sends generated content through the normal pipeline: a message row is
 * created and the send engine performs routing, failover, suppression and
 * usage accounting.
 */
export async function deliverGeneratedContent(
  db: D1Db,
  schedule: EmailSchedule,
  content: GeneratedContent,
  options: { occurrenceAt: string; idempotencyKey: string },
): Promise<AiDeliveryResult> {
  const template = await resolveEmailTemplate(db, schedule.organizationId, schedule.templateId);
  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, schedule.organizationId))
    .limit(1);
  const orgName = org?.name ?? "";
  const rendered = renderEmailContent(template, null, content.body, {
    name: orgName,
    email: schedule.fromAddress,
    company: orgName,
  });

  const [created] = await db
    .insert(emailMessages)
    .values({
      organizationId: schedule.organizationId,
      apiKeyId: null,
      idempotencyKey: options.idempotencyKey,
      fromAddress: schedule.fromAddress,
      replyToAddress: schedule.replyToAddress,
      toAddresses: schedule.toAddresses,
      subject: content.subject,
      htmlBody: rendered.htmlBody,
      textBody: rendered.textBody,
      tag: schedule.tag,
      metadata: schedule.metadata,
      isTest: schedule.isTest === true,
      scheduledAt: null,
      emailProviderId: schedule.emailProviderId ?? null,
      scheduleId: schedule.id,
      status: "queued",
      attemptCount: 0,
      totalCostMicros: "0",
    })
    .returning();

  if (!created) {
    return { status: "failed", messageId: null, error: "Failed to create the email message." };
  }

  const result = await processMessage(created.id);
  if (result.status === "delivered") {
    await recordAutomationOutcome(db, schedule.id, "success", null);
    return { status: "sent", messageId: created.id, error: null };
  }
  if (result.status === "pending_reconciliation") {
    const error = "The provider outcome is ambiguous — the message is awaiting reconciliation.";
    await recordAutomationOutcome(db, schedule.id, "skipped", error);
    return { status: "pending_reconciliation", messageId: created.id, error };
  }
  const error = result.error ?? "The scheduled send failed.";
  await recordAutomationOutcome(db, schedule.id, "failed", error);
  return { status: "failed", messageId: created.id, error };
}

/**
 * Records the outcome of an automation occurrence on the schedule row, so
 * the schedules list shows the same last-run information as a static
 * schedule.
 */
export async function recordAutomationOutcome(
  db: D1Db,
  scheduleId: string,
  status: "success" | "failed" | "skipped",
  error: string | null,
): Promise<void> {
  const now = new Date().toISOString();
  if (status === "success") {
    await db
      .update(emailSchedules)
      .set({
        runCount: sql`${emailSchedules.runCount} + 1`,
        lastRunAt: now,
        lastRunStatus: "success",
        lastRunError: null,
        updatedAt: now,
      })
      .where(eq(emailSchedules.id, scheduleId));
    return;
  }
  await db
    .update(emailSchedules)
    .set({
      lastRunAt: now,
      lastRunStatus: status,
      lastRunError: error,
      updatedAt: now,
    })
    .where(eq(emailSchedules.id, scheduleId));
}

async function failExecution(
  db: D1Db,
  executionId: string,
  error: string,
): Promise<AiAutomationRunResult> {
  await updateExecutionStatus(db, executionId, "failed", { error });
  return { outcome: "failed", executionId, error };
}

async function recordAutomationAudit(
  schedule: EmailSchedule,
  executionId: string,
  action: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  try {
    await createAuditLogInternal({
      organizationId: schedule.organizationId,
      actorType: "system",
      action,
      targetType: "email_schedule",
      targetId: schedule.id,
      metadata: { ...metadata, executionId },
    });
  } catch (error) {
    console.warn(
      `[ai-automation] failed to record audit '${action}':`,
      error instanceof Error ? error.message : error,
    );
  }
}
