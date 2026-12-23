"use client";

import { useState, useEffect, type FormEvent } from "react";
import {
  Button,
  Card,
  Table,
  Modal,
  Badge,
  Alert,
  Select,
  LoadingState,
  ConfirmDialog,
  useToast,
} from "@/components/ui";
import {
  createRoutingRule,
  getRoutingRule,
  updateRoutingRule,
  deleteRoutingRule,
  listOrganizations,
  getEmailProvider,
} from "@/actions";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { type Organization, type RoutingRule, type ProviderConnection } from "./display";
import { RuleForm } from "./RuleForm";

interface PendingDelete {
  id: string;
  name: string;
}

export default function RoutingRulesPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [rules, setRules] = useState<RoutingRule[]>([]);
  const [providers, setProviders] = useState<ProviderConnection[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [showEdit, setShowEdit] = useState<RoutingRule | null>(null);
  const [formLoading, setFormLoading] = useState<boolean>(false);
  const [form, setForm] = useState<{
    name: string;
    matchType: string;
    matchValue: string;
    priority: number;
    providerOrder: string[];
    isActive: boolean;
  }>({
    name: "",
    matchType: "all",
    matchValue: "",
    priority: 100,
    providerOrder: [],
    isActive: true,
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
    const fetchRules = async () => {
      try {
        setLoading(true);
        const [ruleData, providerData] = await Promise.all([
          getRoutingRule({ organizationId: selectedOrg.id }) as unknown as Promise<RoutingRule[]>,
          getEmailProvider({ organizationId: selectedOrg.id }) as unknown as Promise<
            ProviderConnection[]
          >,
        ]);
        if (!active) return;
        setRules(ruleData);
        // The rule form lists providers in the order they are tried, so the
        // list starts from the default order (provider priority, lower first).
        setProviders(
          [...providerData].sort(
            (a, b) => a.priority - b.priority || a.displayName.localeCompare(b.displayName),
          ),
        );
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchRules();
    return () => {
      active = false;
    };
  }, [selectedOrg]);

  const refreshRules = async (): Promise<void> => {
    if (!selectedOrg) return;
    const data = (await getRoutingRule({
      organizationId: selectedOrg.id,
    })) as unknown as RoutingRule[];
    setRules(data);
  };

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setFormLoading(true);
    try {
      await createRoutingRule({
        organizationId: selectedOrg.id,
        name: form.name,
        matchType: form.matchType as "all" | "domain" | "tag",
        matchValue: form.matchValue || undefined,
        providerOrder: form.providerOrder,
        priority: form.priority,
        isActive: form.isActive,
      });
      setShowCreate(false);
      setForm({
        name: "",
        matchType: "all",
        matchValue: "",
        priority: 100,
        providerOrder: [],
        isActive: true,
      });
      await refreshRules();
      toast.showToast("Routing rule created.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setFormLoading(false);
    }
  };

  const handleUpdate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg || !showEdit) return;
    setFormLoading(true);
    try {
      await updateRoutingRule({
        id: showEdit.id,
        organizationId: selectedOrg.id,
        data: {
          name: form.name,
          matchType: form.matchType as "all" | "domain" | "tag",
          matchValue: form.matchValue || undefined,
          providerOrder: form.providerOrder,
          priority: form.priority,
          isActive: form.isActive,
        },
      });
      setShowEdit(null);
      await refreshRules();
      toast.showToast("Routing rule updated.");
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
      await deleteRoutingRule({
        id: pendingDelete.id,
        organizationId: selectedOrg.id,
      });
      setPendingDelete(null);
      await refreshRules();
      toast.showToast("Routing rule deleted.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  const toggleProvider = (providerId: string) => {
    setForm((current) => ({
      ...current,
      providerOrder: current.providerOrder.includes(providerId)
        ? current.providerOrder.filter((id) => id !== providerId)
        : [...current.providerOrder, providerId],
    }));
  };

  const providerNameById = (id: string): string =>
    providers.find((provider) => provider.id === id)?.displayName ?? "Unknown provider";

  const columns = [
    { key: "name", label: "Name" },
    {
      key: "matchType",
      label: "Match Type",
      render: (v: unknown) => <Badge color="blue">{String(v)}</Badge>,
    },
    {
      key: "matchValue",
      label: "Match Value",
      render: (v: unknown) => (v ? String(v) : <span className="text-gray-500">—</span>),
    },
    {
      key: "providerOrder",
      label: "Providers",
      render: (v: unknown, row: RoutingRule) => {
        const order = row.providerOrder ?? [];
        if (order.length === 0) {
          return <span className="text-gray-500">All enabled providers</span>;
        }
        return (
          <span className="text-gray-700">
            {order.map((id) => providerNameById(id)).join(" → ")}
          </span>
        );
      },
    },
    { key: "priority", label: "Priority" },
    {
      key: "isActive",
      label: "Status",
      render: (v: unknown) =>
        v ? (
          <Badge color="green" dot>
            Active
          </Badge>
        ) : (
          <Badge color="gray">Inactive</Badge>
        ),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: RoutingRule) => (
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={`Edit rule ${row.name}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => {
              setForm({
                name: row.name,
                matchType: row.matchType,
                matchValue: row.matchValue || "",
                priority: row.priority,
                providerOrder: row.providerOrder ?? [],
                isActive: row.isActive,
              });
              setShowEdit(row);
            }}
            className="text-gray-500 hover:text-gray-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-pen" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Delete rule ${row.name}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setPendingDelete({ id: row.id, name: row.name })}
            className="text-red-500 hover:text-red-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-trash" aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Routing Rules</h1>
          <p className="text-sm text-gray-500 mt-1">Configure email routing and fallback logic.</p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={!selectedOrg || !isAdmin}
          title={isAdmin ? undefined : ADMIN_ONLY_HINT}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" /> Add Rule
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
            data={rules}
            emptyMessage="No routing rules yet — default routing uses all enabled providers by priority."
            emptyAction={
              selectedOrg && isAdmin ? (
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  Create your first rule
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Create Routing Rule">
        <RuleForm
          onSubmit={handleCreate}
          title="Create Rule"
          name={form.name}
          matchType={form.matchType}
          matchValue={form.matchValue}
          priority={form.priority}
          isActive={form.isActive}
          providers={providers}
          providerOrder={form.providerOrder}
          onToggleProvider={toggleProvider}
          onFieldChange={(field, value) => setForm({ ...form, [field]: value })}
          onCancel={() => setShowCreate(false)}
          formLoading={formLoading}
        />
      </Modal>
      <Modal open={!!showEdit} onClose={() => setShowEdit(null)} title="Edit Routing Rule">
        <RuleForm
          onSubmit={handleUpdate}
          title="Save Changes"
          name={form.name}
          matchType={form.matchType}
          matchValue={form.matchValue}
          priority={form.priority}
          isActive={form.isActive}
          providers={providers}
          providerOrder={form.providerOrder}
          onToggleProvider={toggleProvider}
          onFieldChange={(field, value) => setForm({ ...form, [field]: value })}
          onCancel={() => setShowEdit(null)}
          formLoading={formLoading}
        />
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete routing rule?"
        message={`"${pendingDelete?.name ?? ""}" will be permanently deleted. This cannot be undone.`}
        confirmLabel="Delete rule"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
