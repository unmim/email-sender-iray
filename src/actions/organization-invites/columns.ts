import { organizationInvites } from "@/lib/db/schema";
import type { OrganizationInvite } from "@/lib/db/schema";

export const INVITE_COLUMNS = {
  id: organizationInvites.id,
  organizationId: organizationInvites.organizationId,
  email: organizationInvites.email,
  role: organizationInvites.role,
  invitedByUserId: organizationInvites.invitedByUserId,
  expiresAt: organizationInvites.expiresAt,
  acceptedAt: organizationInvites.acceptedAt,
  createdAt: organizationInvites.createdAt,
};

export type SerializedOrganizationInvite = Omit<OrganizationInvite, "tokenHash">;
