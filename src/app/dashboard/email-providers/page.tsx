"use client";

import { useState, useEffect, useCallback, type FormEvent } from "react";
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
  createEmailProvider,
  getEmailProvider,
  getProviderQuota,
  updateEmailProvider,
  deleteEmailProvider,
  getProviderHealth,
  listOrganizations,
  listProviderCatalog,
} from "@/actions";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { NoOrganizationNotice } from "@/components/dashboard/NoOrganizationNotice";
import { getReconciliationCapabilities } from "@/lib/reconciliation/capabilities";
import { formatFullDate } from "@/lib/format";
import { formatEstimatedCost } from "@/lib/provider-cost";
import { ProviderForm, type ProviderCatalogEntry } from "./ProviderForm";
import { QuotaCell } from "./QuotaCell";
import { formatLimitInput, parseLimitInput } from "./limit-input";
import { formatCostInput, parseCostInput } from "./cost-input";
import { TestSendModal } from "./TestSendModal";
import type { EmailProvider, Organization, ProviderQuotaUsage } from "./display";

interface ProviderHealth {
  status: string;
  consecutiveFailures: number;
}

interface PendingDelete {
  id: string;
  name: string;
}

const EMPTY_FORM = {
  providerId: "",
  displayName: "",
  credentials: {},
  priority: 100,
  dailyLimit: "",
  monthlyLimit: "",
  costOverride: "",
  webhookSecret: "",
};

const INVALID_LIMIT_MESSAGE =
  "Send limits must be whole numbers of emails — leave a field blank for no limit.";

export default function EmailProvidersPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [providers, setProviders] = useState<EmailProvider[]>([]);
  const [catalog, setCatalog] = useState<ProviderCatalogEntry[]>([]);
  const [healthMap, setHealthMap] = useState<Record<string, ProviderHealth>>({});
  const [healthFailed, setHealthFailed] = useState<Set<string>>(new Set());
  const [quotaUsage, setQuotaUsage] = useState<Record<string, ProviderQuotaUsage>>({});
  const [quotaFailed, setQuotaFailed] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [showEdit, setShowEdit] = useState<EmailProvider | null>(null);
  const [formLoading, setFormLoading] = useState<boolean>(false);
  const [form, setForm] = useState<{
    providerId: string;
    displayName: string;
    credentials: Record<string, string>;
    priority: number;
    dailyLimit: string;
    monthlyLimit: string;
    costOverride: string;
    webhookSecret: string;
  }>(EMPTY_FORM);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [testTarget, setTestTarget] = useState<EmailProvider | null>(null);

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [orgData, catalogData] = await Promise.all([
          listOrganizations() as Promise<Organization[]>,
          listProviderCatalog() as Promise<ProviderCatalogEntry[]>,
        ]);
        if (!active) return;
        setOrgs(orgData);
        setCatalog(catalogData);
        if (orgData.length > 0) setSelectedOrg(orgData[0] ?? null);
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

  const refreshProviders = useCallback(async () => {
    if (!selectedOrg) return;
    const data = (await getEmailProvider({
      organizationId: selectedOrg.id,
    })) as EmailProvider[];
    setProviders(data);
    const [quota, healthResults] = await Promise.all([
      getProviderQuota({ organizationId: selectedOrg.id }).then(
        (value) => ({ ok: true as const, value }),
        () => ({ ok: false as const }),
      ),
      Promise.allSettled(
        data.map((p) => getProviderHealth({ emailProviderId: p.id }) as Promise<ProviderHealth>),
      ),
    ]);
    const hMap: Record<string, ProviderHealth> = {};
    const failed = new Set<string>();
    healthResults.forEach((result, index) => {
      const provider = data[index]!;
      if (result.status === "fulfilled") {
        hMap[provider.id] = result.value;
      } else {
        failed.add(provider.id);
      }
    });
    setHealthMap(hMap);
    setHealthFailed(failed);
    setQuotaUsage(quota.ok ? quota.value : {});
    setQuotaFailed(!quota.ok);
  }, [selectedOrg]);

  useEffect(() => {
    if (!selectedOrg) return;
    let active = true;
    const fetchProviders = async () => {
      try {
        setLoading(true);
        await refreshProviders();
        if (!active) return;
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchProviders();
    return () => {
      active = false;
    };
  }, [selectedOrg, refreshProviders]);

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    const daily = parseLimitInput(form.dailyLimit);
    const monthly = parseLimitInput(form.monthlyLimit);
    if (!daily.ok || !monthly.ok) {
      setError(INVALID_LIMIT_MESSAGE);
      return;
    }
    const cost = parseCostInput(form.costOverride);
    if (!cost.ok) {
      setError(cost.message);
      return;
    }
    setFormLoading(true);
    try {
      await createEmailProvider({
        organizationId: selectedOrg.id,
        providerId: form.providerId,
        displayName: form.displayName,
        credentials: form.credentials,
        priority: form.priority,
        dailyLimit: daily.value,
        monthlyLimit: monthly.value,
        costOverrideMicros: cost.value,
        webhookSecret: form.webhookSecret || undefined,
      });
      setShowCreate(false);
      setForm(EMPTY_FORM);
      await refreshProviders();
      toast.showToast("Provider connected.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setFormLoading(false);
    }
  };

  const handleUpdate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg || !showEdit) return;
    const daily = parseLimitInput(form.dailyLimit);
    const monthly = parseLimitInput(form.monthlyLimit);
    if (!daily.ok || !monthly.ok) {
      setError(INVALID_LIMIT_MESSAGE);
      return;
    }
    const cost = parseCostInput(form.costOverride);
    if (!cost.ok) {
      setError(cost.message);
      return;
    }
    setFormLoading(true);
    try {
      const filledCredentials = Object.fromEntries(
        Object.entries(form.credentials).filter(([, v]) => v.trim() !== ""),
      );
      await updateEmailProvider({
        id: showEdit.id,
        organizationId: selectedOrg.id,
        data: {
          displayName: form.displayName,
          priority: form.priority,
          dailyLimit: daily.value,
          monthlyLimit: monthly.value,
          costOverrideMicros: cost.value,
          ...(Object.keys(filledCredentials).length > 0 ? { credentials: filledCredentials } : {}),
          ...(form.webhookSecret.trim() !== "" ? { webhookSecret: form.webhookSecret } : {}),
        },
      });
      setShowEdit(null);
      setForm(EMPTY_FORM);
      await refreshProviders();
      toast.showToast("Provider updated.");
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
      await deleteEmailProvider({
        id: pendingDelete.id,
        organizationId: selectedOrg.id,
      });
      setPendingDelete(null);
      await refreshProviders();
      toast.showToast("Provider deleted.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  const getProviderName = (providerId: string): string => {
    return catalog.find((c) => c.id === providerId)?.slug || "unknown";
  };

  const getEstimatedCost = (row: EmailProvider): string => {
    if (row.costOverrideMicros) {
      return formatEstimatedCost(row.costOverrideMicros);
    }
    const listPrice = catalog.find((c) => c.id === row.providerId)?.baseCostPerEmailMicros ?? "0";
    return formatEstimatedCost(listPrice);
  };

  const HEALTH_COLORS: Record<string, "green" | "yellow" | "red" | "gray"> = {
    healthy: "green",
    degraded: "yellow",
    down: "red",
  };

  const columns = [
    { key: "displayName", label: "Name" },
    {
      key: "providerId",
      label: "Provider",
      render: (v: unknown) => <Badge color="indigo">{getProviderName(v as string)}</Badge>,
    },
    { key: "priority", label: "Priority" },
    {
      key: "isEnabled",
      label: "Status",
      render: (v: unknown) =>
        v ? (
          <Badge color="green" dot>
            Enabled
          </Badge>
        ) : (
          <Badge color="gray">Disabled</Badge>
        ),
    },
    {
      key: "health",
      label: "Health",
      render: (_: unknown, row: EmailProvider) => {
        if (healthFailed.has(row.id)) {
          return (
            <span className="text-xs text-amber-600" title="Health data could not be loaded">
              unknown
            </span>
          );
        }
        const h = healthMap[row.id];
        if (!h) return <span className="text-gray-400 text-xs">—</span>;
        return (
          <div className="flex items-center gap-2">
            <Badge color={HEALTH_COLORS[h.status] || "gray"} dot>
              {h.status}
            </Badge>
            {h.consecutiveFailures > 0 && (
              <span className="text-xs text-red-500">{h.consecutiveFailures} failures</span>
            )}
          </div>
        );
      },
    },
    {
      key: "quota",
      label: "Quota",
      render: (_: unknown, row: EmailProvider) => (
        <QuotaCell
          usage={quotaUsage[row.id]}
          dailyLimit={row.dailyLimit}
          monthlyLimit={row.monthlyLimit}
          failed={quotaFailed}
        />
      ),
    },
    {
      key: "estimatedCost",
      label: "Est. cost",
      render: (_: unknown, row: EmailProvider) => (
        <span
          className="text-gray-600"
          title="Estimated provider cost per email — not a provider invoice"
        >
          {getEstimatedCost(row)}
        </span>
      ),
    },
    {
      key: "createdAt",
      label: "Created",
      render: (v: unknown) => formatFullDate(v as string),
    },
    {
      key: "recovery",
      label: "Recovery",
      render: (_: unknown, row: EmailProvider) => {
        const capabilities = getReconciliationCapabilities(getProviderName(row.providerId));
        if (!capabilities.idempotentReissue && !capabilities.statusProbe) {
          return (
            <span
              className="text-xs text-gray-400"
              title="No documented idempotent re-send or status lookup — unresolved sends need an operator decision in the provider's dashboard."
            >
              —
            </span>
          );
        }
        const parts = [
          capabilities.statusProbe ? "probe" : null,
          capabilities.idempotentReissue
            ? `re-issue (key TTL ${capabilities.idempotencyKeyTtlHours}h)`
            : null,
        ].filter((part): part is string => part !== null);
        return (
          <span
            className="text-xs text-gray-600"
            title="What ESIray may resolve automatically when a send outcome is uncertain."
          >
            {parts.join(" · ")}
          </span>
        );
      },
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: EmailProvider) => (
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={`Send test email via ${row.displayName}`}
            title={isAdmin ? "Send test email" : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setTestTarget(row)}
            className="text-gray-500 hover:text-gray-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-paper-plane" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Edit provider ${row.displayName}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => {
              setForm({
                displayName: row.displayName,
                providerId: row.providerId,
                credentials: {},
                priority: row.priority,
                dailyLimit: formatLimitInput(row.dailyLimit),
                monthlyLimit: formatLimitInput(row.monthlyLimit),
                costOverride: formatCostInput(row.costOverrideMicros),
                webhookSecret: "",
              });
              setShowEdit(row);
            }}
            className="text-gray-500 hover:text-gray-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-pen" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Delete provider ${row.displayName}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setPendingDelete({ id: row.id, name: row.displayName })}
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
          <h1 className="text-2xl font-bold text-gray-900">Email Providers</h1>
          <p className="text-sm text-gray-500 mt-1">Connect and manage email sending providers.</p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={!selectedOrg || !isAdmin}
          title={isAdmin ? undefined : ADMIN_ONLY_HINT}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" /> Add Provider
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

      {!loading && orgs.length === 0 && <NoOrganizationNotice />}

      {error && <Alert variant="error">{error}</Alert>}

      <Card>
        {loading ? (
          <LoadingState />
        ) : (
          <Table
            columns={columns}
            data={providers}
            emptyMessage="No providers connected — connect one to start sending."
            emptyAction={
              selectedOrg && isAdmin ? (
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  Connect your first provider
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Add Email Provider">
        <ProviderForm
          onSubmit={handleCreate}
          title="Add Provider"
          providerId={form.providerId}
          displayName={form.displayName}
          credentials={form.credentials}
          priority={form.priority}
          dailyLimit={form.dailyLimit}
          monthlyLimit={form.monthlyLimit}
          costOverride={form.costOverride}
          webhookSecret={form.webhookSecret}
          onFieldChange={(field, value) =>
            setForm((prev) => ({
              ...prev,
              [field]: value,
              ...(field === "credentials" && typeof value === "object"
                ? { credentials: value }
                : {}),
            }))
          }
          catalog={catalog}
          onCancel={() => {
            setShowCreate(false);
            setForm(EMPTY_FORM);
          }}
          formLoading={formLoading}
        />
      </Modal>

      <Modal open={!!showEdit} onClose={() => setShowEdit(null)} title="Edit Provider">
        <ProviderForm
          onSubmit={handleUpdate}
          title="Save Changes"
          providerId={form.providerId}
          displayName={form.displayName}
          credentials={form.credentials}
          priority={form.priority}
          dailyLimit={form.dailyLimit}
          monthlyLimit={form.monthlyLimit}
          costOverride={form.costOverride}
          webhookSecret={form.webhookSecret}
          connectionId={showEdit?.id}
          onFieldChange={(field, value) =>
            setForm((prev) => ({
              ...prev,
              [field]: value,
              ...(field === "credentials" && typeof value === "object"
                ? { credentials: value }
                : {}),
            }))
          }
          catalog={catalog}
          onCancel={() => {
            setShowEdit(null);
            setForm(EMPTY_FORM);
          }}
          formLoading={formLoading}
          isEdit
        />
      </Modal>

      <TestSendModal
        open={!!testTarget}
        organizationId={selectedOrg?.id ?? ""}
        target={testTarget}
        onClose={() => setTestTarget(null)}
        onSent={refreshProviders}
      />

      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete provider?"
        message={`"${pendingDelete?.name ?? ""}" will be disconnected and its stored credentials permanently deleted. Routing rules referencing it will skip it. This cannot be undone.`}
        confirmLabel="Delete provider"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
