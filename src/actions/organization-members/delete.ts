"use server";

import { getDb } from "@/lib/db/db";
import { organizationMembers } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";

interface RemoveMemberInput {
  id: string;
  organizationId: string;
}

export async function removeMember({
  id,
  organizationId,
}: RemoveMemberInput): Promise<{ success: boolean }> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);

  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can remove members", "FORBIDDEN", 403);
  }

  const [target] = await db
    .select()
    .from(organizationMembers)
    .where(
      and(eq(organizationMembers.id, id), eq(organizationMembers.organizationId, organizationId)),
    )
    .limit(1);

  if (!target) {
    throw new ActionError("Member not found", "NOT_FOUND", 404);
  }

  if (target.role === "owner" && membership.role !== "owner") {
    throw new ActionError("Only owners can remove other owners", "FORBIDDEN", 403);
  }

  await db
    .delete(organizationMembers)
    .where(
      and(eq(organizationMembers.id, id), eq(organizationMembers.organizationId, organizationId)),
    );

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "member.removed",
    targetType: "organization_member",
    targetId: id,
    metadata: { role: target.role },
  });

  return { success: true };
}
