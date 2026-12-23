"use client";

import { useState, useEffect } from "react";
import { Card, Table, Badge, Alert, Select, Input, LoadingState } from "@/components/ui";
import { listAuditLogs, listOrganizations } from "@/actions";
import { formatFullDate } from "@/lib/format";
import { selectCurrentOrganization } from "@/lib/current-organization";

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface AuditLog extends Record<string, unknown> {
  id: string;
  action: string;
  actorType: string;
  targetType: string | null;
  ipAddress: string | null;
  createdAt: string;
}

interface Filters {
  actorType: string;
  action: string;
}

const ACTOR_COLORS: Record<string, "blue" | "indigo" | "gray"> = {
  user: "blue",
  api_key: "indigo",
  system: "gray",
};

export default function AuditLogsPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [filters, setFilters] = useState<Filters>({ actorType: "", action: "" });
  const [actionDraft, setActionDraft] = useState<string>("");
  const [offset, setOffset] = useState<number>(0);

  const AUDIT_PAGE_SIZE = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((prev) =>
        prev.action === actionDraft.trim() ? prev : { ...prev, action: actionDraft.trim() },
      );
    }, 400);
    return () => clearTimeout(timer);
  }, [actionDraft]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const data = (await listOrganizations()) as Organization[];
        if (!active) return;
        setOrgs(data);
        if (data.length > 0) setSelectedOrg(data[0] ?? null);
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedOrg) return;
    let active = true;
    const fetchLogs = async () => {
      try {
        setLoading(true);
        const data = (await listAuditLogs({
          organizationId: selectedOrg.id,
          actorType: filters.actorType as "user" | "api_key" | "system" | undefined,
          action: filters.action || undefined,
          limit: AUDIT_PAGE_SIZE,
          offset,
        })) as AuditLog[];
        if (!active) return;
        setLogs(data);
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchLogs();
    return () => {
      active = false;
    };
  }, [selectedOrg, filters, offset]);

  const columns = [
    {
      key: "action",
      label: "Action",
      render: (v: unknown) => (
        <code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">{String(v)}</code>
      ),
    },
    {
      key: "actorType",
      label: "Actor",
      render: (v: unknown) => (
        <Badge color={ACTOR_COLORS[v as string] || "gray"}>{String(v)}</Badge>
      ),
    },
    {
      key: "targetType",
      label: "Target",
      render: (v: unknown) => (v ? String(v) : "—"),
    },
    {
      key: "ipAddress",
      label: "IP",
      render: (v: unknown) => (v ? <code className="text-xs">{String(v)}</code> : "—"),
    },
    {
      key: "createdAt",
      label: "Time",
      render: (v: unknown) => formatFullDate(v as string),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Audit Logs</h1>
        <p className="text-sm text-gray-500 mt-1">
          Immutable log of sensitive actions performed in your organization.
        </p>
      </div>

      {orgs.length > 1 && (
        <Select
          fullWidth={false}
          aria-label="Organization"
          value={selectedOrg?.id || ""}
          onChange={(e) => {
            setSelectedOrg(selectCurrentOrganization(orgs, e.target.value));
            setOffset(0);
          }}
        >
          {orgs.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      )}

      {error && <Alert variant="error">{error}</Alert>}

      <div className="flex flex-col gap-3 sm:flex-row">
        <Select
          fullWidth={false}
          label="Actor type"
          className="sm:w-44"
          value={filters.actorType}
          onChange={(e) => {
            setFilters({ ...filters, actorType: e.target.value });
            setOffset(0);
          }}
        >
          <option value="">All actors</option>
          <option value="user">User</option>
          <option value="api_key">API Key</option>
          <option value="system">System</option>
        </Select>
        <Input
          label="Action contains"
          placeholder="e.g. provider.connected"
          hint="Filters after you stop typing."
          containerClassName="sm:w-56"
          value={actionDraft}
          onChange={(e) => {
            setActionDraft(e.target.value);
            setOffset(0);
          }}
        />
      </div>

      <Card>
        {loading ? (
          <LoadingState />
        ) : (
          <>
            <Table
              columns={columns}
              data={logs}
              emptyMessage="No audit logs — actions like connecting providers or creating API keys appear here."
            />
            <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3">
              <p className="text-xs text-gray-500">
                {logs.length === 0
                  ? "No logs on this page"
                  : `Page ${Math.floor(offset / AUDIT_PAGE_SIZE) + 1} — ${logs.length} shown`}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={offset === 0 || loading}
                  onClick={() => setOffset((current) => Math.max(0, current - AUDIT_PAGE_SIZE))}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={logs.length < AUDIT_PAGE_SIZE || loading}
                  onClick={() => setOffset((current) => current + AUDIT_PAGE_SIZE)}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
