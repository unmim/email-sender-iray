"use server";

import { getDb } from "@/lib/db/db";
import { organizationInvites, organizationMembers } from "@/lib/db/schema";
import type { OrganizationMember } from "@/lib/db/schema";
import { ActionError, serialize, getSession, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { sha256Hex } from "@/lib/crypto";
import { assertTeamMemberCap } from "@/lib/plan-limits";
import { isValidInviteTokenFormat } from "./token";

interface AcceptOrganizationInviteInput {
  token: string;
}

export async function acceptOrganizationInvite({
  token,
}: AcceptOrganizationInviteInput): Promise<OrganizationMember> {
  if (!token || !isValidInviteTokenFormat(token)) {
    throw new ActionError("Invalid invite token", "VALIDATION_ERROR", 400);
  }

  const db = getDb();
  const session = await getSession();
  const userId = session.user.id;

  const [invite] = await db
    .select()
    .from(organizationInvites)
    .where(eq(organizationInvites.tokenHash, await sha256Hex(token)))
    .limit(1);

  if (!invite) {
    throw new ActionError("Invite not found", "NOT_FOUND", 404);
  }

  if (new Date(invite.expiresAt) < new Date()) {
    throw new ActionError("Invite has expired", "VALIDATION_ERROR", 400);
  }

  if (invite.acceptedAt) {
    throw new ActionError("Invite has already been accepted", "CONFLICT", 409);
  }

  if (invite.email !== session.user.email) {
    throw new ActionError("This invite was sent to a different email address", "FORBIDDEN", 403);
  }

  const [existing] = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, invite.organizationId),
        eq(organizationMembers.userId, userId),
      ),
    )
    .limit(1);

  if (existing) {
    throw new ActionError("You are already a member of this organization", "CONFLICT", 409);
  }

  await assertTeamMemberCap(invite.organizationId);

  // Pre-generate the member ID and timestamp so the UPDATE + INSERT run
  // atomically in a single D1 batch. D1 does not support SQL BEGIN/COMMIT.
  // The UNIQUE(organization_id, user_id) constraint guards against duplicate
  // membership; we already pre-checked, and the batch rolls back on conflict.
  const now = new Date().toISOString();
  const memberId = crypto.randomUUID();

  const memberRow: OrganizationMember = {
    id: memberId,
    organizationId: invite.organizationId,
    userId,
    role: invite.role,
    createdAt: now,
  };

  await db.batch([
    db
      .update(organizationInvites)
      .set({ acceptedAt: now })
      .where(eq(organizationInvites.id, invite.id)),
    db.insert(organizationMembers).values(memberRow),
  ]);

  await recordAudit({
    organizationId: invite.organizationId,
    actorUserId: userId,
    action: "invite.accepted",
    targetType: "organization_invite",
    targetId: invite.id,
    metadata: { email: invite.email, role: invite.role },
  });

  return serialize(memberRow);
}
