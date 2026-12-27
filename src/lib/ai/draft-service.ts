import { getDb } from "@/lib/db/db";
import { aiSettings, recipientProfiles, AI_PROVIDER_BUILTIN } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { DomainError } from "@/domain/errors";
import { getAiAdapter } from "@/lib/ai";
import { getDefaultAiModel } from "@/lib/ai/catalog";
import { generateAiText, buildAiAuditMetadata } from "@/lib/ai/generation";
import type { AiGenerationOutcome } from "@/lib/ai/generation";
import {
  buildDraftPrompt,
  buildSelectedContext,
  isProfileContextKey,
  validateUserInstruction,
} from "@/lib/ai/prompts";
import type { ProfileContextKey } from "@/lib/ai/prompts";
import { parseGeneratedDraft } from "@/lib/ai/output-validation";
import { normalizeAiConversation } from "@/lib/ai/conversation";
import { buildAttachmentNotice } from "@/lib/ai/multimodal";
import { AiQuotaError } from "@/lib/ai/quota";
import { AiGenerationError, AiProviderError } from "@/lib/ai/types";
import { parseAllowedProfileIds, parseAiModelTargets } from "@/lib/ai/settings";
import {
  mapAiGenerationError,
  mapAiProviderError,
  mapAiQuotaError,
  AI_ERROR_CODES,
} from "@/lib/ai/errors";
import { assertDraftAttachmentConsent, loadDraftAttachments } from "@/lib/ai/draft-attachments";

export interface GenerateAiDraftServiceInput {
  organizationId: string;
  profileId: string;
  mode: "compose" | "improve";
  contextKeys: string[];
  userInstruction?: string;
  existingSubject?: string | null;
  existingBody?: string | null;
  confirmed?: boolean;
  attachmentIds?: string[];
}

export interface GeneratedAiDraft {
  subject: string;
  body: string;
  provider: string;
  providerDisplayName: string;
  model: string;
  fallbackUsed: boolean;
  attachmentCount: number;
  auditMetadata: Record<string, unknown>;
}

export async function generateAiDraftService(
  input: GenerateAiDraftServiceInput,
): Promise<GeneratedAiDraft> {
  if (!input.organizationId) {
    throw new DomainError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!input.profileId) {
    throw new DomainError("profileId is required", "VALIDATION_ERROR", 400);
  }

  const { mode, selected } = validateDraftRequest(input);
  const instruction = validateInstruction(input.userInstruction ?? "");
  const db = getDb();

  const [settings] = await db
    .select({
      mode: aiSettings.mode,
      provider: aiSettings.provider,
      model: aiSettings.model,
      fallbackModels: aiSettings.fallbackModels,
      allowedProfileIds: aiSettings.allowedProfileIds,
    })
    .from(aiSettings)
    .where(eq(aiSettings.organizationId, input.organizationId))
    .limit(1);

  const effectiveMode = settings?.mode ?? "disabled";
  if (effectiveMode === "disabled") {
    throw new DomainError(
      "AI assistance is disabled for this organization. Enable it in settings first.",
      AI_ERROR_CODES.DISABLED,
      403,
    );
  }
  if (effectiveMode === "ask" && input.confirmed !== true) {
    throw new DomainError(
      "This organization requires confirmation before each AI-assisted operation",
      AI_ERROR_CODES.CONFIRMATION_REQUIRED,
      403,
    );
  }

  const provider = settings?.provider ?? AI_PROVIDER_BUILTIN;
  const model = settings?.model ?? getDefaultAiModel(provider) ?? "";
  const fallbacks = parseAiModelTargets(settings?.fallbackModels ?? null);

  const [profile] = await db
    .select()
    .from(recipientProfiles)
    .where(
      and(
        eq(recipientProfiles.id, input.profileId),
        eq(recipientProfiles.organizationId, input.organizationId),
      ),
    )
    .limit(1);

  if (!profile) {
    throw new DomainError("Profile not found", "NOT_FOUND", 404);
  }

  if (effectiveMode === "allow") {
    const allowed = parseAllowedProfileIds(settings?.allowedProfileIds ?? null);
    if (!allowed.includes(profile.id)) {
      throw new DomainError(
        "AI is not allowed for this recipient profile",
        AI_ERROR_CODES.PROFILE_NOT_ALLOWED,
        403,
      );
    }
  }

  const draftPrompt = buildDraftPrompt({
    mode,
    context: buildSelectedContext(
      {
        name: profile.name,
        purpose: profile.purpose,
        preferences: profile.preferences,
        tone: profile.tone,
        instructions: profile.instructions,
      },
      selected,
    ),
    recipientName: profile.name,
    userInstruction: instruction,
    existingSubject: input.existingSubject,
    existingBody: input.existingBody,
  });

  const attachments = await loadDraftAttachments(
    db,
    input.organizationId,
    profile.id,
    input.attachmentIds ?? [],
  );
  assertDraftAttachmentConsent(attachments, [{ provider, model }, ...fallbacks]);

  const attachmentNotice = buildAttachmentNotice(attachments);
  const messages = normalizeAiConversation({
    systemPrompt: draftPrompt.systemPrompt,
    userPrompt: attachmentNotice
      ? `${draftPrompt.prompt}\n\n${attachmentNotice}`
      : draftPrompt.prompt,
  });

  let outcome: AiGenerationOutcome;
  try {
    outcome = await generateAiText(db, {
      organizationId: input.organizationId,
      primary: { provider, model },
      fallbacks,
      messages,
      attachments,
      validateOutput: (text) => {
        parseGeneratedDraft(text);
      },
    });
  } catch (error) {
    throw mapGenerationFailure(error);
  }

  const draft = parseGeneratedDraft(outcome.result.text);
  const adapter = getAiAdapter(outcome.result.provider);

  return {
    subject: draft.subject,
    body: draft.body,
    provider: outcome.result.provider,
    providerDisplayName: adapter?.displayName ?? outcome.result.provider,
    model: outcome.result.model,
    fallbackUsed: outcome.fallbackUsed,
    attachmentCount: outcome.attachmentCount,
    auditMetadata: {
      mode,
      contextFields: selected,
      ...buildAiAuditMetadata(outcome),
    },
  };
}

function validateDraftRequest(input: GenerateAiDraftServiceInput): {
  mode: "compose" | "improve";
  selected: ProfileContextKey[];
} {
  if (input.mode !== "compose" && input.mode !== "improve") {
    throw new DomainError("Unknown generation mode", "VALIDATION_ERROR", 400);
  }
  if (!Array.isArray(input.contextKeys)) {
    throw new DomainError("contextKeys must be a list of profile fields", "VALIDATION_ERROR", 400);
  }
  const selected: ProfileContextKey[] = [];
  for (const key of input.contextKeys) {
    if (!isProfileContextKey(key)) {
      throw new DomainError("Unknown profile field selected", "VALIDATION_ERROR", 400);
    }
    if (!selected.includes(key)) selected.push(key);
  }
  if (selected.length === 0) {
    throw new DomainError(
      "Select at least one profile field to include in the AI context",
      "VALIDATION_ERROR",
      400,
    );
  }
  return { mode: input.mode, selected };
}

function validateInstruction(value: string): string {
  try {
    return validateUserInstruction(value);
  } catch (error: unknown) {
    throw new DomainError(
      error instanceof Error ? error.message : "Invalid instruction",
      "VALIDATION_ERROR",
      400,
    );
  }
}

function mapGenerationFailure(error: unknown): DomainError {
  if (error instanceof AiQuotaError) return mapAiQuotaError(error);
  if (error instanceof AiGenerationError) return mapAiGenerationError(error);
  if (error instanceof AiProviderError) return mapAiProviderError(error);
  return new DomainError("The AI provider failed unexpectedly", AI_ERROR_CODES.PROVIDER, 502);
}
