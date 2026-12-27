"use server";

import { getDb } from "@/lib/db/db";
import { organizations } from "@/lib/db/schema";
import type { Organization } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isAdmin } from "../_lib";
import { eq } from "drizzle-orm";

interface DeleteOrganizationInput {
  id: string;
}

export async function deleteOrganization({ id }: DeleteOrganizationInput): Promise<Organization> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(id);
  const isSystemAdmin = isAdmin(membership.user);

  if (membership.role !== "owner" && !isSystemAdmin) {
    throw new ActionError(
      "Only the organization owner or a system admin can delete it",
      "FORBIDDEN",
      403,
    );
  }

  const [result] = await db.delete(organizations).where(eq(organizations.id, id)).returning();

  if (!result) {
    throw new ActionError("Organization not found", "NOT_FOUND", 404);
  }

  return serialize(result);
}
