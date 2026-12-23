"use server";

import { getDb } from "@/lib/db/db";
import { organizationInvites } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { INVITE_COLUMNS, type SerializedOrganizationInvite } from "./columns";

interface RevokeOrganizationInviteInput {
  id: string;
  organizationId: string;
}

export async function revokeOrganizationInvite({
  id,
  organizationId,
}: RevokeOrganizationInviteInput): Promise<SerializedOrganizationInvite> {
  const db = getDb();
  if (!id) {
    throw new ActionError("id is required", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can revoke invites", "FORBIDDEN", 403);
  }

  const [result] = await db
    .delete(organizationInvites)
    .where(
      and(eq(organizationInvites.id, id), eq(organizationInvites.organizationId, organizationId)),
    )
    .returning(INVITE_COLUMNS);

  if (!result) {
    throw new ActionError("Invite not found", "NOT_FOUND", 404);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "invite.revoked",
    targetType: "organization_invite",
    targetId: result.id,
    metadata: { email: result.email },
  });

  return serialize(result);
}
