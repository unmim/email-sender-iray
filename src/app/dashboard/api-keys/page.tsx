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
import { createApiKey, getApiKey, revokeApiKey, listOrganizations } from "@/actions";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { NoOrganizationNotice } from "@/components/dashboard/NoOrganizationNotice";
import { API_KEY_SCOPES, API_KEY_SCOPE_DESCRIPTIONS } from "@/lib/api-key-scopes";
import type { ApiKeyScope } from "@/lib/api-key-scopes";
import { formatFullDate } from "@/lib/format";

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface ApiKey extends Record<string, unknown> {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  revokedAt: string | null;
  organizationId: string;
  createdAt: string;
}

interface PendingRevoke {
  id: string;
  name: string;
}

export default function ApiKeysPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [createLoading, setCreateLoading] = useState<boolean>(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<PendingRevoke | null>(null);
  const [revoking, setRevoking] = useState<boolean>(false);
  const [form, setForm] = useState<{ name: string; scopes: ApiKeyScope[] }>({
    name: "",
    scopes: ["send"],
  });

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
    const fetchKeys = async () => {
      try {
        setLoading(true);
        const data = (await getApiKey({
          organizationId: selectedOrg.id,
        })) as unknown as ApiKey[];
        if (!active) return;
        setKeys(data);
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchKeys();
    return () => {
      active = false;
    };
  }, [selectedOrg]);

  const refreshKeys = async (): Promise<void> => {
    if (!selectedOrg) return;
    const data = (await getApiKey({
      organizationId: selectedOrg.id,
    })) as unknown as ApiKey[];
    setKeys(data);
  };

  const toggleScope = (scope: ApiKeyScope): void => {
    setForm((current) => ({
      ...current,
      scopes: current.scopes.includes(scope)
        ? current.scopes.filter((candidate) => candidate !== scope)
        : [...current.scopes, scope],
    }));
  };

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setCreateLoading(true);
    try {
      const result = (await createApiKey({
        organizationId: selectedOrg.id,
        name: form.name,
        scopes: form.scopes,
      })) as unknown as { key: string };
      setNewKey(result.key);
      setShowCreate(false);
      setForm({ name: "", scopes: ["send"] });
      await refreshKeys();
      toast.showToast("API key generated.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setCreateLoading(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!selectedOrg || !pendingRevoke) return;
    setRevoking(true);
    try {
      await revokeApiKey({
        id: pendingRevoke.id,
        organizationId: selectedOrg.id,
      });
      setPendingRevoke(null);
      await refreshKeys();
      toast.showToast("API key revoked.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setRevoking(false);
    }
  };

  const columns = [
    { key: "name", label: "Name" },
    {
      key: "keyPrefix",
      label: "Key",
      render: (v: unknown) => (
        <code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">{String(v)}...</code>
      ),
    },
    {
      key: "scopes",
      label: "Scopes",
      render: (v: unknown) =>
        (v as string[])?.map((s: string) => (
          <Badge key={s} color="blue" className="mr-1">
            {s}
          </Badge>
        )),
    },
    {
      key: "revokedAt",
      label: "Status",
      render: (v: unknown) =>
        v ? (
          <Badge color="red">Revoked</Badge>
        ) : (
          <Badge color="green" dot>
            Active
          </Badge>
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
      render: (_: unknown, row: ApiKey) =>
        !row.revokedAt && (
          <button
            type="button"
            aria-label={`Revoke API key ${row.name}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setPendingRevoke({ id: row.id, name: row.name })}
            className="text-red-500 hover:text-red-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-ban" aria-hidden="true" />
          </button>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">API Keys</h1>
          <p className="text-sm text-gray-500 mt-1">Manage API keys for authentication.</p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={!selectedOrg || !isAdmin}
          title={isAdmin ? undefined : ADMIN_ONLY_HINT}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" /> Generate Key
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

      {newKey && (
        <Alert variant="success" title="API Key Generated">
          <span className="font-mono text-xs break-all">{newKey}</span>
          <p className="mt-1 text-xs">Copy this key now. It won&apos;t be shown again.</p>
        </Alert>
      )}

      <Card>
        {loading ? (
          <LoadingState />
        ) : (
          <Table
            columns={columns}
            data={keys}
            emptyMessage="No API keys yet"
            emptyAction={
              selectedOrg && isAdmin ? (
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  Generate your first key
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Generate API Key">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Name"
            placeholder="Production Key"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-gray-700">Scopes</legend>
            <p className="text-xs text-gray-500">
              Existing send-only keys keep working. Add only the capabilities this key needs.
            </p>
            {API_KEY_SCOPES.map((scope) => (
              <label
                key={scope}
                htmlFor={`api-key-scope-${scope}`}
                className="flex items-start gap-3 rounded-md border border-gray-200 p-3"
              >
                <input
                  id={`api-key-scope-${scope}`}
                  type="checkbox"
                  checked={form.scopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span>
                  <span className="block text-sm font-medium text-gray-900">{scope}</span>
                  <span className="block text-xs text-gray-500">
                    {API_KEY_SCOPE_DESCRIPTIONS[scope]}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={createLoading}
              disabled={form.scopes.length === 0}
              title={form.scopes.length === 0 ? "Select at least one scope" : undefined}
            >
              Generate
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!pendingRevoke}
        title="Revoke API key?"
        message={`"${pendingRevoke?.name ?? ""}" will stop working immediately. Applications using it will get 401 responses. This cannot be undone.`}
        confirmLabel="Revoke key"
        loading={revoking}
        onConfirm={handleConfirmRevoke}
        onClose={() => setPendingRevoke(null)}
      />
    </div>
  );
}
