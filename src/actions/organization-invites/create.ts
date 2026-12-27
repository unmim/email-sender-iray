"use server";

import { getDb } from "@/lib/db/db";
import { organizationInvites, organizations } from "@/lib/db/schema";
import type { OrganizationInvite } from "@/lib/db/schema";
import { ActionError, serialize, verifyOrgMembership, isOrgAdmin, recordAudit } from "../_lib";
import { eq, and } from "drizzle-orm";
import { randomHex, sha256Hex } from "@/lib/crypto";
import { assertTeamMemberCap } from "@/lib/plan-limits";
import { buildAppUrl } from "@/lib/app-url";
import { deliverOrganizationInviteEmail } from "@/lib/email/invite-emails";

interface CreateOrganizationInviteInput {
  organizationId: string;
  email: string;
  role?: string;
}

export type InviteEmailDelivery =
  | { status: "sent" }
  | { status: "failed"; code: string }
  | { status: "unavailable"; reason: string };

export type CreatedOrganizationInvite = Omit<OrganizationInvite, "tokenHash"> & {
  token: string;
  emailDelivery: InviteEmailDelivery;
};

async function resolveOrganizationName(organizationId: string): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return row?.name ?? null;
}

async function deliverInviteEmail(input: {
  organizationId: string;
  email: string;
  role: string;
  token: string;
  inviterName: string;
}): Promise<InviteEmailDelivery> {
  const inviteUrl = buildAppUrl(`/invite/${input.token}`);
  if (!inviteUrl) {
    return { status: "unavailable", reason: "app-url-not-configured" };
  }

  const organizationName =
    (await resolveOrganizationName(input.organizationId)) ?? "your organization";

  try {
    const result = await deliverOrganizationInviteEmail(input.email, {
      url: inviteUrl,
      organizationName,
      inviterName: input.inviterName,
      role: input.role,
    });
    if (result.status === "sent") return { status: "sent" };
    if (result.status === "failed") return { status: "failed", code: result.code };
    return { status: "unavailable", reason: result.reason };
  } catch {
    return { status: "failed", code: "delivery-error" };
  }
}

export async function createOrganizationInvite({
  organizationId,
  email,
  role = "member",
}: CreateOrganizationInviteInput): Promise<CreatedOrganizationInvite> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }
  if (!email || typeof email !== "string") {
    throw new ActionError("email is required", "VALIDATION_ERROR", 400);
  }
  if (!["admin", "member"].includes(role)) {
    throw new ActionError("role must be admin or member", "VALIDATION_ERROR", 400);
  }

  const membership = await verifyOrgMembership(organizationId);
  if (!isOrgAdmin(membership)) {
    throw new ActionError("Only owners and admins can invite members", "FORBIDDEN", 403);
  }

  await assertTeamMemberCap(organizationId);

  const trimmedEmail = email.trim().toLowerCase();

  const [existing] = await db
    .select({ id: organizationInvites.id })
    .from(organizationInvites)
    .where(
      and(
        eq(organizationInvites.organizationId, organizationId),
        eq(organizationInvites.email, trimmedEmail),
      ),
    )
    .limit(1);

  if (existing) {
    throw new ActionError("An invite already exists for this email", "CONFLICT", 409);
  }

  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const [result] = await db
    .insert(organizationInvites)
    .values({
      organizationId,
      email: trimmedEmail,
      role,
      tokenHash,
      invitedByUserId: membership.user.id,
      expiresAt: expiresAt.toISOString(),
    })
    .returning();

  if (!result) {
    throw new ActionError("Failed to create invite", "INTERNAL_ERROR", 500);
  }

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action: "invite.created",
    targetType: "organization_invite",
    targetId: result.id,
    metadata: { email: trimmedEmail, role },
  });

  const emailDelivery = await deliverInviteEmail({
    organizationId,
    email: trimmedEmail,
    role,
    token,
    inviterName: membership.user.name || membership.user.email || "A teammate",
  });

  await recordAudit({
    organizationId,
    actorUserId: membership.userId,
    action:
      emailDelivery.status === "sent"
        ? "invite.email_sent"
        : emailDelivery.status === "failed"
          ? "invite.email_failed"
          : "invite.email_unavailable",
    targetType: "organization_invite",
    targetId: result.id,
    metadata: { email: trimmedEmail, ...emailDelivery },
  });

  return serialize({
    id: result.id,
    organizationId: result.organizationId,
    email: result.email,
    role: result.role,
    token,
    invitedByUserId: result.invitedByUserId,
    expiresAt: result.expiresAt,
    acceptedAt: result.acceptedAt,
    createdAt: result.createdAt,
    emailDelivery,
  });
}
