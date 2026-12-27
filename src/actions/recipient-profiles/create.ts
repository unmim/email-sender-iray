"use server";

import { getDb } from "@/lib/db/db";
import { recipientProfiles } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { assertRecipientProfileCap } from "@/lib/plan-limits";
import { serializeRecipientProfile } from "./shared";
import type { SerializedRecipientProfile } from "./shared";
import { validateRecipientProfileInput } from "./validate";
import { and, eq } from "drizzle-orm";
import { isUniqueConstraintViolation } from "../_lib/errors";

interface CreateRecipientProfileInput {
  organizationId: string;
  name: string;
  purpose?: string | null;
  preferences?: string | null;
  tone?: string | null;
  instructions?: string | null;
}

export async function createRecipientProfile({
  organizationId,
  name,
  purpose,
  preferences,
  tone,
  instructions,
}: CreateRecipientProfileInput): Promise<SerializedRecipientProfile> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can manage recipient profiles", "FORBIDDEN", 403);
  }

  let validated;
  try {
    validated = validateRecipientProfileInput({ name, purpose, preferences, tone, instructions });
  } catch (error) {
    throw new ActionError(
      error instanceof Error ? error.message : "Invalid profile",
      "VALIDATION_ERROR",
      400,
    );
  }

  await assertRecipientProfileCap(organizationId);

  const [existing] = await db
    .select({ id: recipientProfiles.id })
    .from(recipientProfiles)
    .where(
      and(
        eq(recipientProfiles.organizationId, organizationId),
        eq(recipientProfiles.name, validated.name),
      ),
    )
    .limit(1);
  if (existing) {
    throw new ActionError("A profile with this name already exists", "CONFLICT", 409);
  }

  try {
    const [result] = await db
      .insert(recipientProfiles)
      .values({
        organizationId,
        name: validated.name,
        purpose: validated.purpose,
        preferences: validated.preferences,
        tone: validated.tone,
        instructions: validated.instructions,
      })
      .returning();

    if (!result) {
      throw new ActionError("Failed to create profile", "INTERNAL_ERROR", 500);
    }

    await recordAudit({
      organizationId,
      actorUserId: membership.userId,
      action: "recipient_profile.created",
      targetType: "recipient_profile",
      targetId: result.id,
      metadata: { name: result.name },
    });

    return serialize(serializeRecipientProfile(result));
  } catch (error) {
    if (isUniqueConstraintViolation(error)) {
      throw new ActionError("A profile with this name already exists", "CONFLICT", 409);
    }
    throw error;
  }
}
