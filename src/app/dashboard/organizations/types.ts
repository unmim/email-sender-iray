export interface OrganizationRow extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
  createdAt: string;
}

export interface MemberRow extends Record<string, unknown> {
  id: string;
  userId: string;
  role: string;
  organizationId: string;
  createdAt: string;
}

export interface InviteRow extends Record<string, unknown> {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export type PendingAction =
  | { kind: "delete-org"; org: OrganizationRow }
  | { kind: "remove-member"; member: MemberRow }
  | { kind: "revoke-invite"; invite: InviteRow };
