"use client";

import { Button, Card, Table, Badge, LoadingState } from "@/components/ui";
import { formatFullDate } from "@/lib/format";
import type { InviteRow, OrganizationRow, PendingAction } from "./types";

interface InvitesTabProps {
  invites: InviteRow[];
  loading: boolean;
  selectedOrg: OrganizationRow | null;
  isAdmin: boolean;
  /** False when this deployment cannot deliver transactional email. */
  emailDeliveryAvailable: boolean;
  onInvite: () => void;
  onPendingAction: (action: PendingAction) => void;
}

export function InvitesTab({
  invites,
  loading,
  selectedOrg,
  isAdmin,
  emailDeliveryAvailable,
  onInvite,
  onPendingAction,
}: InvitesTabProps) {
  const columns = [
    { key: "email", label: "Email" },
    {
      key: "role",
      label: "Role",
      render: (v: unknown) => (
        <Badge color={v === "admin" ? "indigo" : "gray"}>{v as string}</Badge>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (_: unknown, row: InviteRow) => {
        if (row.acceptedAt) return <Badge color="green">Accepted</Badge>;
        if (new Date(row.expiresAt) < new Date()) return <Badge color="red">Expired</Badge>;
        return <Badge color="yellow">Pending</Badge>;
      },
    },
    {
      key: "expiresAt",
      label: "Expires",
      render: (v: unknown) => formatFullDate(v as string),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: InviteRow) => (
        <button
          type="button"
          aria-label={`Revoke invitation for ${row.email}`}
          title={isAdmin ? "Revoke invitation" : "Requires organization owner or admin role"}
          disabled={!isAdmin}
          onClick={() => onPendingAction({ kind: "revoke-invite", invite: row })}
          className="text-red-500 hover:text-red-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <i className="fa-solid fa-trash" aria-hidden="true" />
        </button>
      ),
    },
  ];

  return (
    <Card>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-500">
          {selectedOrg
            ? emailDeliveryAvailable
              ? `Pending invitations for ${selectedOrg.name}. Each invitation is emailed automatically and the link stays available as a fallback.`
              : `Pending invitations for ${selectedOrg.name}. Email delivery is not available yet, so share the invitation link instead — it works once and expires in 7 days.`
            : "Select an organization to manage invitations."}
        </p>
        <Button
          onClick={onInvite}
          disabled={!selectedOrg || !isAdmin}
          title={isAdmin ? undefined : "Requires organization owner or admin role"}
        >
          <i className="fa-solid fa-paper-plane" aria-hidden="true" /> Invite Member
        </Button>
      </div>
      {loading ? (
        <LoadingState />
      ) : (
        <Table
          columns={columns}
          data={invites}
          emptyMessage="No invitations yet — invite your first team member."
        />
      )}
    </Card>
  );
}
