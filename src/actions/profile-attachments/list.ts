"use server";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/db";
import { profileAttachments, recipientProfiles } from "@/lib/db/schema";
import { ActionError, isOrgAdmin, recordAudit, serialize, verifyOrgMembership } from "../_lib";
import { serializeProfileAttachment, type SerializedProfileAttachment } from "./shared";

/** Lists the images attached to one recipient profile (organization scoped). */
export async function listProfileAttachments(input: {
  organizationId: string;
  profileId: string;
}): Promise<SerializedProfileAttachment[]> {
  const db = getDb();
  if (!input.organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!input.profileId) {
    throw new ActionError("profileId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(input.organizationId);

  const rows = await db
    .select()
    .from(profileAttachments)
    .where(
      and(
        eq(profileAttachments.organizationId, input.organizationId),
        eq(profileAttachments.profileId, input.profileId),
      ),
    );

  return serialize(rows.map(serializeProfileAttachment));
}
