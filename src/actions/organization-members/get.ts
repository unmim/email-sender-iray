"use server";

import { getDb } from "@/lib/db/db";
import { organizationMembers } from "@/lib/db/schema";
import type { OrganizationMember } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq } from "drizzle-orm";

interface GetMemberInput {
  id?: string;
  organizationId?: string;
}

export async function getMember({
  id,
  organizationId,
}: GetMemberInput): Promise<OrganizationMember | OrganizationMember[]> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select()
      .from(organizationMembers)
      .where(eq(organizationMembers.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Member not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Member");

    return serialize(result);
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(organizationMembers)
    .where(eq(organizationMembers.organizationId, organizationId));

  return serialize(results);
}
