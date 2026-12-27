"use server";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/db";
import { profileAttachments } from "@/lib/db/schema";
import { ActionError, isOrgAdmin, recordAudit, serialize, verifyOrgMembership } from "../_lib";
import { serializeAttachmentProviderAllowlist } from "@/lib/attachments/policy";
import { isAiProviderId } from "@/lib/ai/catalog";
import { serializeProfileAttachment, type SerializedProfileAttachment } from "./shared";

/**
 * Changes which providers may receive an existing attachment.
 *
 * Consent is revocable: narrowing the list immediately stops the file from
 * reaching the removed providers on the next generation.
 */
export async function updateProfileAttachmentProviders(input: {
  organizationId: string;
  id: string;
  allowedProviders: string[];
}): Promise<SerializedProfileAttachment> {
  const db = getDb();
  if (!input.organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!input.id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!Array.isArray(input.allowedProviders) || input.allowedProviders.length === 0) {
    throw new ActionError(
      "Choose at least one AI provider that may receive this image",
      "VALIDATION_ERROR",
      400,
    );
  }

  const providers: string[] = [];
  for (const entry of input.allowedProviders) {
    if (typeof entry !== "string" || !isAiProviderId(entry)) {
      throw new ActionError("Unknown AI provider selected", "VALIDATION_ERROR", 400);
    }
    if (!providers.includes(entry)) providers.push(entry);
  }

  const membership = await verifyOrgMembership(input.organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError(
      "Only owners and admins can manage recipient profile attachments",
      "FORBIDDEN",
      403,
    );
  }

  const [updated] = await db
    .update(profileAttachments)
    .set({
      allowedProviders: serializeAttachmentProviderAllowlist(providers),
      updatedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(profileAttachments.id, input.id),
        eq(profileAttachments.organizationId, input.organizationId),
      ),
    )
    .returning();

  if (!updated) {
    throw new ActionError("Attachment not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId: input.organizationId,
    actorUserId: membership.userId,
    action: "recipient_profile.attachment_consent_updated",
    targetType: "recipient_profile",
    targetId: updated.profileId,
    metadata: {
      attachmentId: updated.id,
      allowedProviders: providers,
    },
  });

  return serialize(serializeProfileAttachment(updated));
}
