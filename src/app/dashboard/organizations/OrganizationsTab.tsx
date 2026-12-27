"use client";

import { Button, Card, Table, Badge, LoadingState } from "@/components/ui";
import { isOrgOwner } from "@/lib/org-role";
import { formatFullDate } from "@/lib/format";
import type { OrganizationRow, PendingAction } from "./types";

interface OrganizationsTabProps {
  orgs: OrganizationRow[];
  loading: boolean;
  onCreate: () => void;
  onPendingAction: (action: PendingAction) => void;
}

export function OrganizationsTab({
  orgs,
  loading,
  onCreate,
  onPendingAction,
}: OrganizationsTabProps) {
  const columns = [
    { key: "name", label: "Name" },
    {
      key: "slug",
      label: "Slug",
      render: (v: unknown) => (
        <code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">{String(v)}</code>
      ),
    },
    {
      key: "role",
      label: "Your Role",
      render: (v: unknown) => (
        <Badge color={v === "owner" ? "indigo" : "gray"}>{v as string}</Badge>
      ),
    },
    {
      key: "createdAt",
      label: "Created",
      render: (v: unknown) => formatFullDate(v as string),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: OrganizationRow) => {
        const owner = isOrgOwner(row.role);
        return (
          <button
            type="button"
            aria-label={`Delete organization ${row.name}`}
            title={owner ? undefined : "Only the organization owner can delete it"}
            disabled={!owner}
            onClick={() => onPendingAction({ kind: "delete-org", org: row })}
            className="text-red-500 hover:text-red-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-trash" aria-hidden="true" />
          </button>
        );
      },
    },
  ];

  return (
    <Card>
      {loading ? (
        <LoadingState />
      ) : (
        <Table
          columns={columns}
          data={orgs}
          emptyMessage="No organizations yet"
          emptyAction={
            <Button size="sm" onClick={onCreate}>
              Create your first organization
            </Button>
          }
        />
      )}
    </Card>
  );
}
