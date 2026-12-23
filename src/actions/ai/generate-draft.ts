"use server";

import { ActionError, serialize, verifyOrgMembership, recordAudit } from "../_lib";
import { DomainError } from "@/domain/errors";
import { generateAiDraftService } from "@/lib/ai/draft-service";

interface GenerateAiDraftInput {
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

interface GeneratedDraft {
  subject: string;
  body: string;
  provider: string;
  providerDisplayName: string;
  model: string;
  fallbackUsed: boolean;
  attachmentCount: number;
}

export async function generateAiDraft(input: GenerateAiDraftInput): Promise<GeneratedDraft> {
  const membership = await verifyOrgMembership(input.organizationId);

  try {
    const result = await generateAiDraftService(input);

    await recordAudit({
      organizationId: input.organizationId,
      actorUserId: membership.userId,
      action: "ai.draft_generated",
      targetType: "recipient_profile",
      targetId: input.profileId,
      metadata: result.auditMetadata,
    });

    return serialize({
      subject: result.subject,
      body: result.body,
      provider: result.provider,
      providerDisplayName: result.providerDisplayName,
      model: result.model,
      fallbackUsed: result.fallbackUsed,
      attachmentCount: result.attachmentCount,
    });
  } catch (error: unknown) {
    if (error instanceof ActionError) throw error;
    if (error instanceof DomainError) {
      throw new ActionError(error.message, error.code, error.statusCode);
    }
    throw error;
  }
}
