"use client";

import { useState, useEffect, type FormEvent } from "react";
import {
  Button,
  Card,
  Table,
  Modal,
  Input,
  Badge,
  Alert,
  Select,
  LoadingState,
  ConfirmDialog,
  useToast,
} from "@/components/ui";
import {
  createSuppression,
  listSuppressions,
  deleteSuppression,
  listOrganizations,
} from "@/actions";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { formatFullDate } from "@/lib/format";
import type { SuppressionReason } from "@/lib/db/schema/enums";

const REASONS = ["bounced", "complained", "unsubscribed", "manual"] as const;

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface Suppression extends Record<string, unknown> {
  id: string;
  emailAddress: string;
  reason: string;
  note: string | null;
  createdAt: string;
}

interface PendingDelete {
  id: string;
  emailAddress: string;
}

export default function SuppressionsPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [suppressions, setSuppressions] = useState<Suppression[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [formLoading, setFormLoading] = useState<boolean>(false);
  const [form, setForm] = useState<{ emailAddress: string; reason: string; note: string }>({
    emailAddress: "",
    reason: "manual",
    note: "",
  });
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);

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
    const fetchSuppressions = async () => {
      try {
        setLoading(true);
        const data = (await listSuppressions({
          organizationId: selectedOrg.id,
        })) as Suppression[];
        if (!active) return;
        setSuppressions(data);
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchSuppressions();
    return () => {
      active = false;
    };
  }, [selectedOrg]);

  const refreshSuppressions = async (): Promise<void> => {
    if (!selectedOrg) return;
    const data = (await listSuppressions({
      organizationId: selectedOrg.id,
    })) as Suppression[];
    setSuppressions(data);
  };

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setFormLoading(true);
    try {
      await createSuppression({
        organizationId: selectedOrg.id,
        emailAddress: form.emailAddress,
        reason: form.reason as SuppressionReason,
        note: form.note || undefined,
      });
      setShowCreate(false);
      setForm({ emailAddress: "", reason: "manual", note: "" });
      await refreshSuppressions();
      toast.showToast("Suppression added.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setFormLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedOrg || !pendingDelete) return;
    setDeleting(true);
    try {
      await deleteSuppression({
        id: pendingDelete.id,
        organizationId: selectedOrg.id,
      });
      setPendingDelete(null);
      await refreshSuppressions();
      toast.showToast("Suppression removed.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  const REASON_COLORS: Record<string, "red" | "yellow" | "gray"> = {
    bounced: "red",
    complained: "red",
    unsubscribed: "yellow",
    manual: "gray",
  };

  const columns = [
    { key: "emailAddress", label: "Email Address" },
    {
      key: "reason",
      label: "Reason",
      render: (v: unknown) => (
        <Badge color={REASON_COLORS[v as string] || "gray"}>{v as string}</Badge>
      ),
    },
    {
      key: "note",
      label: "Note",
      render: (v: unknown) =>
        v ? (
          <span className="text-xs text-gray-500 truncate max-w-[200px] block">{v as string}</span>
        ) : (
          <span className="text-gray-500">—</span>
        ),
    },
    {
      key: "createdAt",
      label: "Added",
      render: (v: unknown) => formatFullDate(v as string),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: Suppression) => (
        <button
          type="button"
          aria-label={`Remove suppression for ${row.emailAddress}`}
          title={isAdmin ? undefined : ADMIN_ONLY_HINT}
          disabled={!isAdmin}
          onClick={() => setPendingDelete({ id: row.id, emailAddress: row.emailAddress })}
          className="text-red-500 hover:text-red-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <i className="fa-solid fa-trash" aria-hidden="true" />
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Suppressions</h1>
          <p className="text-sm text-gray-500 mt-1">
            Manage blocked email addresses. Suppressed addresses won&apos;t receive emails.
          </p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={!selectedOrg || !isAdmin}
          title={isAdmin ? undefined : ADMIN_ONLY_HINT}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" /> Add Suppression
        </Button>
      </div>

      {orgs.length > 1 && (
        <Select
          fullWidth={false}
          aria-label="Organization"
          value={selectedOrg?.id || ""}
          onChange={(e) => setSelectedOrg(selectCurrentOrganization(orgs, e.target.value))}
        >
          {orgs.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      )}

      {error && <Alert variant="error">{error}</Alert>}

      <Card>
        {loading ? (
          <LoadingState />
        ) : (
          <Table
            columns={columns}
            data={suppressions}
            emptyMessage="No suppressions — addresses that bounce or complain are added automatically."
            emptyAction={
              selectedOrg && isAdmin ? (
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  Add a suppression
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Add Suppression">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Email Address"
            type="email"
            placeholder="user@example.com"
            value={form.emailAddress}
            onChange={(e) => setForm({ ...form, emailAddress: e.target.value })}
            required
          />
          <Select
            label="Reason"
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
          >
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          <Input
            label="Note (optional)"
            placeholder="Why is this address suppressed?"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={formLoading}>
              Add Suppression
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        title="Remove suppression?"
        message={`${pendingDelete?.emailAddress ?? ""} will no longer be blocked and can receive emails again.`}
        confirmLabel="Remove suppression"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
