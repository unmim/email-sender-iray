"use server";

import { getDb } from "@/lib/db/db";
import { recipientProfiles } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { serializeRecipientProfile } from "./shared";
import type { SerializedRecipientProfile } from "./shared";
import { desc, eq } from "drizzle-orm";

const LIST_LIMIT = 200;

export async function getRecipientProfile(
  id: string,
  organizationId: string,
): Promise<SerializedRecipientProfile> {
  const db = getDb();
  if (!id || !organizationId) {
    throw new ActionError("id and organizationId are required", "VALIDATION_ERROR", 400);
  }

  const [profile] = await db
    .select()
    .from(recipientProfiles)
    .where(eq(recipientProfiles.id, id))
    .limit(1);

  if (!profile) {
    throw new ActionError("Profile not found", "NOT_FOUND", 404);
  }

  await verifyOrgMembershipOrNotFound(profile.organizationId, "Profile");
  return serialize(serializeRecipientProfile(profile));
}

export async function listRecipientProfiles(
  organizationId: string,
): Promise<SerializedRecipientProfile[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const rows = await db
    .select()
    .from(recipientProfiles)
    .where(eq(recipientProfiles.organizationId, organizationId))
    .orderBy(desc(recipientProfiles.createdAt))
    .limit(LIST_LIMIT);

  return serialize(rows.map(serializeRecipientProfile));
}
