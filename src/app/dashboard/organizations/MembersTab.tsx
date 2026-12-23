"use client";

import { Card, Table, LoadingState } from "@/components/ui";
import { formatFullDate } from "@/lib/format";
import type { MemberRow, PendingAction } from "./types";

interface MembersTabProps {
  members: MemberRow[];
  loading: boolean;
  isAdmin: boolean;
  onRoleChange: (memberId: string, role: string) => void;
  onPendingAction: (action: PendingAction) => void;
}

export function MembersTab({
  members,
  loading,
  isAdmin,
  onRoleChange,
  onPendingAction,
}: MembersTabProps) {
  const columns = [
    {
      key: "userId",
      label: "User ID",
      render: (v: unknown) => (
        <code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">
          {String(v).slice(0, 8)}...
        </code>
      ),
    },
    {
      key: "role",
      label: "Role",
      render: (v: unknown, row: MemberRow) => (
        <select
          value={v as string}
          onChange={(e) => onRoleChange(row.id, e.target.value)}
          disabled={v === "owner" || !isAdmin}
          title={isAdmin ? undefined : "Requires organization owner or admin role"}
          className="text-xs rounded border border-gray-300 px-2 py-1 focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)] disabled:bg-gray-50 disabled:cursor-not-allowed"
        >
          <option value="owner">owner</option>
          <option value="admin">admin</option>
          <option value="member">member</option>
        </select>
      ),
    },
    {
      key: "createdAt",
      label: "Joined",
      render: (v: unknown) => formatFullDate(v as string),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: MemberRow) =>
        row.role !== "owner" && (
          <button
            type="button"
            aria-label="Remove member"
            title={isAdmin ? undefined : "Requires organization owner or admin role"}
            disabled={!isAdmin}
            onClick={() => onPendingAction({ kind: "remove-member", member: row })}
            className="text-red-500 hover:text-red-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-user-minus" aria-hidden="true" />
          </button>
        ),
    },
  ];

  return (
    <Card>
      {loading ? (
        <LoadingState />
      ) : (
        <Table columns={columns} data={members} emptyMessage="No members" />
      )}
    </Card>
  );
}
