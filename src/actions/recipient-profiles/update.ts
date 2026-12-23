"use server";

import { getDb } from "@/lib/db/db";
import { recipientProfiles } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { serializeRecipientProfile } from "./shared";
import type { SerializedRecipientProfile } from "./shared";
import { validateRecipientProfileInput } from "./validate";
import { and, eq, ne } from "drizzle-orm";

interface UpdateRecipientProfileInput {
  id: string;
  organizationId: string;
  name?: string;
  purpose?: string | null;
  preferences?: string | null;
  tone?: string | null;
  instructions?: string | null;
}

export async function updateRecipientProfile({
  id,
  organizationId,
  name,
  purpose,
  preferences,
  tone,
  instructions,
}: UpdateRecipientProfileInput): Promise<SerializedRecipientProfile> {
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

  const [existing] = await db
    .select()
    .from(recipientProfiles)
    .where(and(eq(recipientProfiles.id, id), eq(recipientProfiles.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new ActionError("Profile not found", "NOT_FOUND", 404);
  }

  let validated;
  try {
    validated = validateRecipientProfileInput({
      name: name ?? existing.name,
      purpose: purpose !== undefined ? purpose : existing.purpose,
      preferences: preferences !== undefined ? preferences : existing.preferences,
      tone: tone !== undefined ? tone : existing.tone,
      instructions: instructions !== undefined ? instructions : existing.instructions,
    });
  } catch (error) {
    throw new ActionError(
      error instanceof Error ? error.message : "Invalid profile",
      "VALIDATION_ERROR",
      400,
    );
  }

  if (validated.name !== existing.name) {
    const [conflict] = await db
      .select({ id: recipientProfiles.id })
      .from(recipientProfiles)
      .where(
        and(
          eq(recipientProfiles.organizationId, organizationId),
          eq(recipientProfiles.name, validated.name),
          ne(recipientProfiles.id, id),
        ),
      )
      .limit(1);
    if (conflict) {
      throw new ActionError("A profile with this name already exists", "CONFLICT", 409);
    }
  }

  const [result] = await db
    .update(recipientProfiles)
    .set({
      name: validated.name,
      purpose: validated.purpose,
      preferences: validated.preferences,
      tone: validated.tone,
      instructions: validated.instructions,
      updatedAt: new Date().toISOString(),
    })
    .where(and(eq(recipientProfiles.id, id), eq(recipientProfiles.organizationId, organizationId)))
    .returning();

  if (!result) {
    throw new ActionError("Profile not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "recipient_profile.updated",
    targetType: "recipient_profile",
    targetId: result.id,
    metadata: { name: result.name },
  });

  return serialize(serializeRecipientProfile(result));
}
