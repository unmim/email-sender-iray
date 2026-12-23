"use server";

import { getDb } from "@/lib/db/db";
import { aiSettings, profileAttachments, recipientProfiles } from "@/lib/db/schema";
import { ActionError, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { serializeRecipientProfile } from "./shared";
import { parseAllowedProfileIds } from "../ai/shared";
import { removeAttachmentObject } from "@/lib/attachments/storage";
import { and, eq, ne } from "drizzle-orm";

interface DeleteRecipientProfileInput {
  id: string;
  organizationId: string;
}

export async function deleteRecipientProfile({
  id,
  organizationId,
}: DeleteRecipientProfileInput): Promise<{ id: string }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage recipient profiles", "FORBIDDEN", 403);
  }

  const attachments = await db
    .select({ id: profileAttachments.id, storageKey: profileAttachments.storageKey })
    .from(profileAttachments)
    .where(
      and(
        eq(profileAttachments.organizationId, organizationId),
        eq(profileAttachments.profileId, id),
      ),
    );

  const [result] = await db
    .delete(recipientProfiles)
    .where(and(eq(recipientProfiles.id, id), eq(recipientProfiles.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Profile not found", "NOT_FOUND", 404);
  }

  for (const attachment of attachments) {
    await removeAttachmentObject(attachment.storageKey).catch(() => undefined);
  }

  const [settings] = await db
    .select({ allowedProfileIds: aiSettings.allowedProfileIds })
    .from(aiSettings)
    .where(and(eq(aiSettings.organizationId, organizationId), ne(aiSettings.mode, "disabled")))
    .limit(1);
  const currentIds = parseAllowedProfileIds(settings?.allowedProfileIds ?? null);
  const remaining = currentIds.filter((pid) => pid !== id);
  if (remaining.length !== currentIds.length) {
    await db
      .update(aiSettings)
      .set({ allowedProfileIds: JSON.stringify(remaining), updatedAt: new Date().toISOString() })
      .where(eq(aiSettings.organizationId, organizationId));
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "recipient_profile.deleted",
    targetType: "recipient_profile",
    targetId: result.id,
    metadata: { name: result.name },
  });

  return { id: result.id };
}
