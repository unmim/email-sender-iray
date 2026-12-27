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
  createSendingDomain,
  getSendingDomain,
  deleteSendingDomain,
  getDomainProviderVerification,
  getEmailProvider,
  listOrganizations,
  listProviderCatalog,
} from "@/actions";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { NoOrganizationNotice } from "@/components/dashboard/NoOrganizationNotice";
import { formatFullDate } from "@/lib/format";
import DomainVerificationPanel from "./DomainVerificationPanel";

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface SendingDomain extends Record<string, unknown> {
  id: string;
  domain: string;
  organizationId: string;
  createdAt: string;
}

interface DomainVerification extends Record<string, unknown> {
  id: string;
  sendingDomainId: string;
  emailProviderId: string;
  status: string;
}

interface ProviderCatalogEntry extends Record<string, unknown> {
  id: string;
  slug: string;
  displayName: string;
}

interface ConnectedProvider extends Record<string, unknown> {
  id: string;
  providerId: string;
  displayName: string;
  isEnabled: boolean;
}

interface PendingDelete {
  id: string;
  domain: string;
}

interface VerificationTarget {
  sendingDomain: SendingDomain;
  emailProviderId: string;
  providerName: string;
}

export default function SendingDomainsPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [domains, setDomains] = useState<SendingDomain[]>([]);
  const [verifications, setVerifications] = useState<Record<string, DomainVerification[]>>({});
  const [verificationFailed, setVerificationFailed] = useState<Set<string>>(new Set());
  const [catalog, setCatalog] = useState<ProviderCatalogEntry[]>([]);
  const [connectedProviders, setConnectedProviders] = useState<ConnectedProvider[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [showVerify, setShowVerify] = useState<SendingDomain | null>(null);
  const [verificationTarget, setVerificationTarget] = useState<VerificationTarget | null>(null);
  const [formLoading, setFormLoading] = useState<boolean>(false);
  const [form, setForm] = useState<{ domain: string }>({ domain: "" });
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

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

  useEffect(() => {
    if (!selectedOrg) return;
    let active = true;
    const fetchDomains = async () => {
      try {
        setLoading(true);
        const [data, connected] = await Promise.all([
          getSendingDomain({ organizationId: selectedOrg.id }) as Promise<SendingDomain[]>,
          getEmailProvider({ organizationId: selectedOrg.id }) as Promise<ConnectedProvider[]>,
        ]);
        const vMap: Record<string, DomainVerification[]> = {};
        const failed = new Set<string>();
        const settled = await Promise.allSettled(
          data.map(
            (d) =>
              getDomainProviderVerification({ sendingDomainId: d.id }) as Promise<
                DomainVerification[]
              >,
          ),
        );
        settled.forEach((result, index) => {
          const domain = data[index]!;
          if (result.status === "fulfilled") {
            vMap[domain.id] = result.value;
          } else {
            failed.add(domain.id);
          }
        });
        if (!active) return;
        setDomains(data);
        setConnectedProviders(connected);
        setVerifications(vMap);
        setVerificationFailed(failed);
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchDomains();
    return () => {
      active = false;
    };
  }, [selectedOrg]);

  const refreshDomains = async (): Promise<void> => {
    if (!selectedOrg) return;
    const data = (await getSendingDomain({
      organizationId: selectedOrg.id,
    })) as SendingDomain[];
    setDomains(data);
  };

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setFormLoading(true);
    try {
      await createSendingDomain({
        organizationId: selectedOrg.id,
        domain: form.domain,
      });
      setShowCreate(false);
      setForm({ domain: "" });
      await refreshDomains();
      toast.showToast("Sending domain registered.");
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
      await deleteSendingDomain({
        id: pendingDelete.id,
        organizationId: selectedOrg.id,
      });
      setPendingDelete(null);
      await refreshDomains();
      toast.showToast("Sending domain deleted.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  const refreshVerifications = async (sendingDomainId: string): Promise<void> => {
    const vData = (await getDomainProviderVerification({
      sendingDomainId,
    })) as DomainVerification[];
    setVerifications((prev) => ({ ...prev, [sendingDomainId]: vData }));
  };

  const openVerification = (sendingDomain: SendingDomain, emailProviderId: string): void => {
    setShowVerify(null);
    setVerificationTarget({
      sendingDomain,
      emailProviderId,
      providerName: resolveProviderName(emailProviderId),
    });
  };

  const STATUS_COLORS: Record<string, "yellow" | "green" | "red" | "gray"> = {
    pending: "yellow",
    verified: "green",
    failed: "red",
  };

  const resolveProviderName = (connectedProviderId: string): string => {
    const connected = connectedProviders.find((c) => c.id === connectedProviderId);
    if (!connected) return "provider";
    return catalog.find((c) => c.id === connected.providerId)?.displayName || connected.displayName;
  };

  const columns = [
    {
      key: "domain",
      label: "Domain",
      render: (v: unknown) => (
        <code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">{String(v)}</code>
      ),
    },
    {
      key: "verifications",
      label: "Provider Status",
      render: (_: unknown, row: SendingDomain) => {
        if (verificationFailed.has(row.id)) {
          return (
            <span className="text-xs text-amber-600" title="Verification data could not be loaded">
              unknown
            </span>
          );
        }
        const vList = verifications[row.id] || [];
        if (vList.length === 0) {
          return <span className="text-gray-500 text-xs">No providers verified</span>;
        }
        return (
          <div className="flex flex-wrap gap-1">
            {vList.map((v) => (
              <Badge key={v.id} color={STATUS_COLORS[v.status] || "gray"}>
                {resolveProviderName(v.emailProviderId)}: {v.status}
              </Badge>
            ))}
          </div>
        );
      },
    },
    {
      key: "createdAt",
      label: "Created",
      render: (v: unknown) => formatFullDate(v as string),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: SendingDomain) => (
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={`Verify ${row.domain} with a provider`}
            title={isAdmin ? "Verify with provider" : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setShowVerify(row)}
            className="text-gray-500 hover:text-gray-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-shield-halved" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Delete domain ${row.domain}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setPendingDelete({ id: row.id, domain: row.domain })}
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
          <h1 className="text-2xl font-bold text-gray-900">Sending Domains</h1>
          <p className="text-sm text-gray-500 mt-1">
            Manage custom sending domains and verify them per provider.
          </p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={!selectedOrg || !isAdmin}
          title={isAdmin ? undefined : ADMIN_ONLY_HINT}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" /> Add Domain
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

      <Alert variant="info">
        Registering a domain here unblocks sending from it. Use the shield button to load the DNS
        records your provider expects, publish them with your DNS provider, then check them — ESIray
        resolves the records over DNS-over-HTTPS and reports whether they match.
      </Alert>

      <Card>
        {loading ? (
          <LoadingState />
        ) : (
          <Table
            columns={columns}
            data={domains}
            emptyMessage="No sending domains — every send requires a registered From domain."
            emptyAction={
              selectedOrg && isAdmin ? (
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  Register your first domain
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Add Sending Domain">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Domain"
            placeholder="mail.yourapp.com"
            value={form.domain}
            onChange={(e) => setForm({ ...form, domain: e.target.value })}
            required
          />
          <Alert variant="info">
            After adding, open the shield action to load the DNS records (SPF, DKIM, CNAME) your
            provider expects, publish them with your domain provider, then check them.
          </Alert>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={formLoading}>
              Add Domain
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!showVerify}
        onClose={() => setShowVerify(null)}
        title="Verify Domain with Provider"
      >
        {showVerify && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              Select a connected provider to verify <strong>{showVerify.domain}</strong> with:
            </p>
            {connectedProviders.length === 0 ? (
              <p className="text-sm text-gray-500">
                No providers connected. Add an email provider first, then verify your domain against
                it.
              </p>
            ) : (
              <div className="space-y-2">
                {connectedProviders.map((p) => {
                  const brand = catalog.find((c) => c.id === p.providerId);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => openVerification(showVerify, p.id)}
                      disabled={formLoading || !p.isEnabled}
                      className="w-full flex items-center justify-between rounded-lg border border-gray-200 px-4 py-3 text-left hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <div>
                        <p className="text-sm font-medium text-gray-900">
                          {brand?.displayName || p.displayName}
                        </p>
                        <p className="text-xs text-gray-500">
                          {p.displayName} · {brand?.slug || "provider"}
                          {!p.isEnabled ? " · disabled" : ""}
                        </p>
                      </div>
                      <i
                        className="fa-solid fa-chevron-right text-gray-400 text-xs"
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end pt-2">
              <Button variant="secondary" type="button" onClick={() => setShowVerify(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!verificationTarget}
        onClose={() => setVerificationTarget(null)}
        title="Verify Domain with Provider"
      >
        {verificationTarget && (
          <DomainVerificationPanel
            sendingDomainId={verificationTarget.sendingDomain.id}
            domain={verificationTarget.sendingDomain.domain}
            emailProviderId={verificationTarget.emailProviderId}
            providerName={verificationTarget.providerName}
            onClose={() => setVerificationTarget(null)}
            onChanged={() => {
              void refreshVerifications(verificationTarget.sendingDomain.id);
            }}
          />
        )}
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete sending domain?"
        message={`"${pendingDelete?.domain ?? ""}" will be removed and all its provider verifications will be deleted. Sends from this domain will be rejected. This cannot be undone.`}
        confirmLabel="Delete domain"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
