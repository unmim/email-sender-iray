"use server";

import { getDb } from "@/lib/db/db";
import { organizationInvites, organizations } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, and, desc } from "drizzle-orm";
import { sha256Hex } from "@/lib/crypto";
import { isValidInviteTokenFormat } from "./token";
import { INVITE_COLUMNS, type SerializedOrganizationInvite } from "./columns";

interface GetOrganizationInviteInput {
  id?: string;
  organizationId?: string;
  limit?: number;
  offset?: number;
}

export async function getOrganizationInvite({
  id,
  organizationId,
  limit = 50,
  offset = 0,
}: GetOrganizationInviteInput): Promise<
  SerializedOrganizationInvite | SerializedOrganizationInvite[]
> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select(INVITE_COLUMNS)
      .from(organizationInvites)
      .where(eq(organizationInvites.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Invite not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Invite");

    return serialize(result);
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select(INVITE_COLUMNS)
    .from(organizationInvites)
    .where(eq(organizationInvites.organizationId, organizationId))
    .orderBy(desc(organizationInvites.createdAt))
    .limit(limit)
    .offset(offset);

  return serialize(results);
}

interface GetOrganizationInviteByTokenInput {
  token: string;
}

export interface PublicOrganizationInvite {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  role: string;
  invitedByUserId: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export async function getOrganizationInviteByToken({
  token,
}: GetOrganizationInviteByTokenInput): Promise<PublicOrganizationInvite> {
  if (!token || !isValidInviteTokenFormat(token)) {
    throw new ActionError("Invite not found", "NOT_FOUND", 404);
  }

  const db = getDb();
  const tokenHash = await sha256Hex(token);
  const [row] = await db
    .select({
      invite: organizationInvites,
      organizationName: organizations.name,
    })
    .from(organizationInvites)
    .innerJoin(organizations, eq(organizationInvites.organizationId, organizations.id))
    .where(eq(organizationInvites.tokenHash, tokenHash))
    .limit(1);

  if (!row) {
    throw new ActionError("Invite not found", "NOT_FOUND", 404);
  }

  const { invite, organizationName } = row;

  if (new Date(invite.expiresAt) < new Date()) {
    throw new ActionError("Invite has expired", "VALIDATION_ERROR", 400);
  }

  if (invite.acceptedAt) {
    throw new ActionError("Invite has already been accepted", "CONFLICT", 409);
  }

  return serialize({
    id: invite.id,
    organizationId: invite.organizationId,
    organizationName,
    email: invite.email,
    role: invite.role,
    invitedByUserId: invite.invitedByUserId,
    expiresAt: invite.expiresAt,
    acceptedAt: invite.acceptedAt,
    createdAt: invite.createdAt,
  });
}
