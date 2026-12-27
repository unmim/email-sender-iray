import { NextResponse } from "next/server";
import { ValidationError } from "@/domain/errors";
import { authenticateApiRequest, apiErrorResponse, rateLimitResponse } from "@/lib/api/route";
import { parseJsonObject, rejectUnknownFields } from "@/lib/api/request";
import { generateAiDraftService } from "@/lib/ai/draft-service";
import type { GenerateAiDraftServiceInput } from "@/lib/ai/draft-service";
import { recordApiAudit } from "@/lib/api/audit";
import {
  AI_MAX_BODY_CHARS,
  AI_MAX_SUBJECT_CHARS,
  AI_MAX_USER_INSTRUCTION_CHARS,
} from "@/lib/ai/config";
import { MAX_ATTACHMENTS_PER_REQUEST } from "@/lib/attachments/config";

const ALLOWED_FIELDS = [
  "profile_id",
  "mode",
  "context_fields",
  "instruction",
  "existing_subject",
  "existing_body",
  "attachment_ids",
] as const;

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const verifiedKey = await authenticateApiRequest(request, ["ai:draft"]);
    const limited = await rateLimitResponse(verifiedKey);
    if (limited) return limited;

    const body = await parseJsonObject(request);
    rejectUnknownFields(body, ALLOWED_FIELDS);
    const input = parseDraftRequest(body);

    const result = await generateAiDraftService({
      ...input,
      organizationId: verifiedKey.organizationId,
      confirmed: true,
    });

    await recordApiAudit({
      organizationId: verifiedKey.organizationId,
      apiKeyId: verifiedKey.apiKeyId,
      action: "ai.draft_generated",
      targetType: "recipient_profile",
      targetId: input.profileId,
      metadata: result.auditMetadata,
      ipAddress: request.headers.get("cf-connecting-ip"),
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json({
      draft: {
        subject: result.subject,
        body: result.body,
      },
      provider: result.provider,
      provider_display_name: result.providerDisplayName,
      model: result.model,
      fallback_used: result.fallbackUsed,
      attachment_count: result.attachmentCount,
    });
  } catch (error: unknown) {
    return apiErrorResponse(error, "API /v1/ai/drafts");
  }
}

function parseDraftRequest(
  body: Record<string, unknown>,
): Omit<GenerateAiDraftServiceInput, "organizationId" | "confirmed"> {
  const profileId = requiredString(body.profile_id, "profile_id", 200);
  const mode = requiredString(body.mode, "mode", 20);
  if (mode !== "compose" && mode !== "improve") {
    throw new ValidationError("'mode' must be either 'compose' or 'improve'");
  }

  const contextFields = requiredStringArray(body.context_fields, "context_fields", 4);
  const instruction = optionalString(
    body.instruction,
    "instruction",
    AI_MAX_USER_INSTRUCTION_CHARS,
  );
  const existingSubject = optionalString(
    body.existing_subject,
    "existing_subject",
    AI_MAX_SUBJECT_CHARS,
  );
  const existingBody = optionalString(body.existing_body, "existing_body", AI_MAX_BODY_CHARS);
  if (mode === "compose" && (existingSubject !== undefined || existingBody !== undefined)) {
    throw new ValidationError("Existing subject and body are only supported in 'improve' mode");
  }

  const attachmentIds = optionalStringArray(
    body.attachment_ids,
    "attachment_ids",
    MAX_ATTACHMENTS_PER_REQUEST,
  );

  return {
    profileId,
    mode,
    contextKeys: contextFields,
    userInstruction: instruction,
    existingSubject,
    existingBody,
    attachmentIds,
  };
}

function requiredString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`Missing or invalid '${field}' field`);
  }
  if (value.length > maxLength) {
    throw new ValidationError(`'${field}' exceeds the ${maxLength}-character limit`);
  }
  return value.trim();
}

function optionalString(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ValidationError(`'${field}' must be a string`);
  }
  if (value.length > maxLength) {
    throw new ValidationError(`'${field}' exceeds the ${maxLength}-character limit`);
  }
  return value;
}

function requiredStringArray(value: unknown, field: string, maxItems: number): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError(`Missing or invalid '${field}' field`);
  }
  if (value.length > maxItems) {
    throw new ValidationError(`'${field}' accepts at most ${maxItems} entries`);
  }
  const entries = value.map((entry, index) => requiredString(entry, `${field}[${index}]`, 200));
  assertUniqueEntries(entries, field);
  return entries;
}

function optionalStringArray(
  value: unknown,
  field: string,
  maxItems: number,
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new ValidationError(`'${field}' must be an array of strings`);
  }
  if (value.length > maxItems) {
    throw new ValidationError(`'${field}' accepts at most ${maxItems} entries`);
  }
  const entries = value.map((entry, index) => requiredString(entry, `${field}[${index}]`, 200));
  assertUniqueEntries(entries, field);
  return entries;
}

/**
 * The published contract for these arrays is `uniqueItems: true`, so a
 * repeated entry is a malformed request instead of something to silently
 * collapse.
 */
function assertUniqueEntries(entries: string[], field: string): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry)) {
      throw new ValidationError(`'${field}' must not contain duplicate entries`);
    }
    seen.add(entry);
  }
}
