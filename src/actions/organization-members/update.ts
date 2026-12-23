"use server";

import { getDb } from "@/lib/db/db";
import { organizationMembers } from "@/lib/db/schema";
import type { OrganizationMember } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";

interface UpdateMemberRoleInput {
  id: string;
  role: string;
  organizationId: string;
}

export async function updateMemberRole({
  id,
  role,
  organizationId,
}: UpdateMemberRoleInput): Promise<OrganizationMember> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }
  if (!["owner", "admin", "member"].includes(role)) {
    throw new ActionError("role must be owner, admin, or member", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);

  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can update member roles", "FORBIDDEN", 403);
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
    throw new ActionError("Only owners can change the owner role", "FORBIDDEN", 403);
  }

  if (role === "owner" && membership.role !== "owner") {
    throw new ActionError("Only owners can assign the owner role", "FORBIDDEN", 403);
  }

  const [result] = await db
    .update(organizationMembers)
    .set({ role })
    .where(
      and(eq(organizationMembers.id, id), eq(organizationMembers.organizationId, organizationId)),
    )
    .returning();

  if (!result) {
    throw new ActionError("Member not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "member.role_changed",
    targetType: "organization_member",
    targetId: result.id,
    metadata: { previousRole: target.role, newRole: role },
  });

  return serialize(result);
}
