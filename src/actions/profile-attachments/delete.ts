"use server";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/db";
import { profileAttachments } from "@/lib/db/schema";
import { ActionError, isOrgAdmin, recordAudit, verifyOrgMembership } from "../_lib";
import { toAttachmentActionError } from "../_lib/attachment-errors";
import { removeAttachmentObject } from "@/lib/attachments/storage";
import { serializeProfileAttachment } from "./shared";

/**
 * Removes one attachment: the encrypted object is deleted first, then the
 * metadata row. A failure to delete the file leaves the row in place so the
 * user can retry instead of losing the pointer to a live object.
 */
export async function deleteProfileAttachment(input: {
  organizationId: string;
  id: string;
}): Promise<{ id: string }> {
  const db = getDb();
  if (!input.organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!input.id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(input.organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError(
      "Only owners and admins can manage recipient profile attachments",
      "FORBIDDEN",
      403,
    );
  }

  const [attachment] = await db
    .select()
    .from(profileAttachments)
    .where(
      and(
        eq(profileAttachments.id, input.id),
        eq(profileAttachments.organizationId, input.organizationId),
      ),
    )
    .limit(1);

  if (!attachment) {
    throw new ActionError("Attachment not found", "NOT_FOUND", 404);
  }

  try {
    await removeAttachmentObject(attachment.storageKey);
  } catch (error: unknown) {
    const actionError = toAttachmentActionError(error);
    if (actionError) throw actionError;
    throw error;
  }

  const [deleted] = await db
    .delete(profileAttachments)
    .where(
      and(
        eq(profileAttachments.id, attachment.id),
        eq(profileAttachments.organizationId, input.organizationId),
      ),
    )
    .returning();

  if (!deleted) {
    throw new ActionError("Attachment not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId: input.organizationId,
    actorUserId: membership.userId,
    action: "recipient_profile.attachment_deleted",
    targetType: "recipient_profile",
    targetId: deleted.profileId,
    metadata: {
      attachmentId: deleted.id,
      fileName: deleted.fileName,
      mimeType: deleted.mimeType,
      byteSize: deleted.byteSize,
    },
  });

  return { id: deleted.id };
}
