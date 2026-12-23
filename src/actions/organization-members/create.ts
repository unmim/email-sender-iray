"use server";

import { getDb } from "@/lib/db/db";
import { organizationMembers } from "@/lib/db/schema";
import type { OrganizationMember } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { assertTeamMemberCap } from "@/lib/plan-limits";

interface AddMemberInput {
  organizationId: string;
  userId: string;
  role?: string;
}

export async function addMember({
  organizationId,
  userId,
  role = "member",
}: AddMemberInput): Promise<OrganizationMember> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!userId) {
    throw new ActionError("userId is required", "VALIDATION_ERROR", 400);
  }
  if (!["owner", "admin", "member"].includes(role)) {
    throw new ActionError("role must be owner, admin, or member", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);

  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can add members", "FORBIDDEN", 403);
  }

  if (role === "owner" && membership.role !== "owner") {
    throw new ActionError("Only owners can assign the owner role", "FORBIDDEN", 403);
  }

  await assertTeamMemberCap(organizationId);

  const [existing] = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.userId, userId),
      ),
    )
    .limit(1);

  if (existing) {
    throw new ActionError("User is already a member", "CONFLICT", 409);
  }

  const [result] = await db
    .insert(organizationMembers)
    .values({ organizationId, userId, role })
    .returning();

  if (!result) {
    throw new ActionError("Failed to add member", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "member.added",
    targetType: "organization_member",
    targetId: result.id,
    metadata: { role },
  });

  return serialize(result);
}
