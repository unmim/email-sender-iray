"use server";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/db";
import { profileAttachments, recipientProfiles } from "@/lib/db/schema";
import { ActionError, isOrgAdmin, recordAudit, serialize, verifyOrgMembership } from "../_lib";
import { toAttachmentActionError } from "../_lib/attachment-errors";
import { inspectImage, ImageInspectionError } from "@/lib/attachments/image-inspect";
import { MAX_ATTACHMENTS_PER_PROFILE, MAX_ATTACHMENT_NAME_CHARS } from "@/lib/attachments/config";
import {
  buildAttachmentObjectKey,
  removeAttachmentObject,
  storeAttachmentBytes,
} from "@/lib/attachments/storage";
import {
  ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE,
  isAttachmentStorageAvailable,
} from "@/lib/attachments/availability";
import { serializeAttachmentProviderAllowlist } from "@/lib/attachments/policy";
import { isAiProviderId } from "@/lib/ai/catalog";
import { serializeProfileAttachment, type SerializedProfileAttachment } from "./shared";

function sanitizeFileName(raw: string): string {
  const trimmed = raw
    .trim()
    .replace(/[^\w.\- ]+/g, "_")
    .slice(0, MAX_ATTACHMENT_NAME_CHARS);
  return trimmed.length > 0 ? trimmed : "image";
}

function parseAllowedProviders(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new ActionError(
      "Choose at least one AI provider that may receive this image",
      "VALIDATION_ERROR",
      400,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new ActionError("Invalid provider selection", "VALIDATION_ERROR", 400);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new ActionError(
      "Choose at least one AI provider that may receive this image",
      "VALIDATION_ERROR",
      400,
    );
  }
  const providers: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string" || !isAiProviderId(entry)) {
      throw new ActionError("Unknown AI provider selected", "VALIDATION_ERROR", 400);
    }
    if (!providers.includes(entry)) providers.push(entry);
  }
  return providers;
}

/**
 * Stores one image on a recipient profile.
 *
 * The upload is treated as hostile input: the declared type is ignored, the
 * real type and pixel dimensions are read from the file's own bytes, and the
 * file is encrypted before it reaches the bucket (FB.3).
 */
export async function createProfileAttachment(
  formData: FormData,
): Promise<SerializedProfileAttachment> {
  const db = getDb();
  const organizationId = String(formData.get("organizationId") ?? "");
  const profileId = String(formData.get("profileId") ?? "");
  const file = formData.get("file");

  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!profileId) {
    throw new ActionError("profileId is required", "VALIDATION_ERROR", 400);
  }
  if (!(file instanceof File)) {
    throw new ActionError("Select an image to upload", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError(
      "Only owners and admins can manage recipient profile attachments",
      "FORBIDDEN",
      403,
    );
  }

  if (!isAttachmentStorageAvailable()) {
    throw new ActionError(ATTACHMENT_STORAGE_UNAVAILABLE_MESSAGE, "STORAGE_UNAVAILABLE", 503);
  }

  const allowedProviders = parseAllowedProviders(formData.get("allowedProviders"));

  const [profile] = await db
    .select({ id: recipientProfiles.id })
    .from(recipientProfiles)
    .where(
      and(
        eq(recipientProfiles.id, profileId),
        eq(recipientProfiles.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!profile) {
    throw new ActionError("Profile not found", "NOT_FOUND", 404);
  }

  const existing = await db
    .select({ id: profileAttachments.id })
    .from(profileAttachments)
    .where(
      and(
        eq(profileAttachments.organizationId, organizationId),
        eq(profileAttachments.profileId, profileId),
      ),
    )
    .limit(MAX_ATTACHMENTS_PER_PROFILE + 1);
  if (existing.length >= MAX_ATTACHMENTS_PER_PROFILE) {
    throw new ActionError(
      `A profile can hold at most ${MAX_ATTACHMENTS_PER_PROFILE} images`,
      "VALIDATION_ERROR",
      400,
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  let inspected;
  try {
    inspected = inspectImage(bytes);
  } catch (error) {
    if (error instanceof ImageInspectionError) {
      throw new ActionError(error.message, "VALIDATION_ERROR", 400);
    }
    throw error;
  }

  const attachmentId = crypto.randomUUID();
  const storageKey = buildAttachmentObjectKey(organizationId, attachmentId);
  const fileName = sanitizeFileName(file.name);

  try {
    await storeAttachmentBytes(storageKey, bytes);
  } catch (error: unknown) {
    const actionError = toAttachmentActionError(error);
    if (actionError) throw actionError;
    throw error;
  }

  try {
    const [result] = await db
      .insert(profileAttachments)
      .values({
        id: attachmentId,
        organizationId,
        profileId,
        fileName,
        mimeType: inspected.mimeType,
        byteSize: inspected.byteSize,
        width: inspected.width,
        height: inspected.height,
        storageKey,
        allowedProviders: serializeAttachmentProviderAllowlist(allowedProviders),
      })
      .returning();

    if (!result) {
      throw new ActionError("Failed to store the attachment", "INTERNAL_ERROR", 500);
    }

    await recordAudit({
      organizationId,
      actorUserId: membership.userId,
      action: "recipient_profile.attachment_created",
      targetType: "recipient_profile",
      targetId: profileId,
      metadata: {
        attachmentId: result.id,
        fileName: result.fileName,
        mimeType: result.mimeType,
        byteSize: result.byteSize,
        allowedProviders,
      },
    });

    return serialize(serializeProfileAttachment(result));
  } catch (error) {
    await removeAttachmentObject(storageKey).catch(() => undefined);
    throw error;
  }
}
