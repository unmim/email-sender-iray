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
  createWebhookEndpoint,
  getWebhookEndpoint,
  updateWebhookEndpoint,
  deleteWebhookEndpoint,
  rotateWebhookEndpointSecret,
  listOrganizations,
} from "@/actions";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { formatFullDate } from "@/lib/format";
import SecretOnceModal from "./SecretOnceModal";
import DeliveryLogModal from "./DeliveryLogModal";

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface WebhookEndpoint extends Record<string, unknown> {
  id: string;
  url: string;
  secret: string;
  subscribedEvents: string[];
  isActive: boolean;
  organizationId: string;
  hasPreviousSecret: boolean;
  previousSecretExpiresAt: string | null;
  createdAt: string;
}

interface PendingDelete {
  id: string;
  url: string;
}

interface RevealedSecret {
  url: string;
  secret: string;
  previousSecretExpiresAt?: string | null;
}

interface WebhookFormProps {
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  title: string;
  url: string;
  subscribedEvents: string;
  onFieldChange: (field: string, value: string) => void;
  onCancel: () => void;
  formLoading: boolean;
}

export default function WebhookEndpointsPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [showEdit, setShowEdit] = useState<WebhookEndpoint | null>(null);
  const [formLoading, setFormLoading] = useState<boolean>(false);
  const [form, setForm] = useState<{ url: string; subscribedEvents: string }>({
    url: "",
    subscribedEvents: "",
  });
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [pendingRotate, setPendingRotate] = useState<PendingDelete | null>(null);
  const [rotating, setRotating] = useState<boolean>(false);
  const [revealedSecret, setRevealedSecret] = useState<RevealedSecret | null>(null);
  const [deliveryEndpoint, setDeliveryEndpoint] = useState<WebhookEndpoint | null>(null);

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
    const fetchEndpoints = async () => {
      try {
        setLoading(true);
        const data = (await getWebhookEndpoint({
          organizationId: selectedOrg.id,
        })) as unknown as WebhookEndpoint[];
        if (!active) return;
        setEndpoints(data);
        setError("");
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchEndpoints();
    return () => {
      active = false;
    };
  }, [selectedOrg]);

  const refreshEndpoints = async (): Promise<void> => {
    if (!selectedOrg) return;
    const data = (await getWebhookEndpoint({
      organizationId: selectedOrg.id,
    })) as unknown as WebhookEndpoint[];
    setEndpoints(data);
  };

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setFormLoading(true);
    try {
      const created = (await createWebhookEndpoint({
        organizationId: selectedOrg.id,
        url: form.url,
        subscribedEvents: form.subscribedEvents
          ? form.subscribedEvents.split(",").map((s: string) => s.trim())
          : [],
      })) as unknown as WebhookEndpoint;
      setShowCreate(false);
      setForm({ url: "", subscribedEvents: "" });
      setRevealedSecret({ url: created.url, secret: created.secret });
      await refreshEndpoints();
      toast.showToast("Webhook endpoint created.");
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
      await updateWebhookEndpoint({
        id: showEdit.id,
        organizationId: selectedOrg.id,
        data: {
          url: form.url,
          subscribedEvents: form.subscribedEvents
            ? form.subscribedEvents.split(",").map((s: string) => s.trim())
            : [],
        },
      });
      setShowEdit(null);
      await refreshEndpoints();
      toast.showToast("Webhook endpoint updated.");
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
      await deleteWebhookEndpoint({
        id: pendingDelete.id,
        organizationId: selectedOrg.id,
      });
      setPendingDelete(null);
      await refreshEndpoints();
      toast.showToast("Webhook endpoint deleted.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmRotate = async () => {
    if (!selectedOrg || !pendingRotate) return;
    setRotating(true);
    try {
      const rotated = await rotateWebhookEndpointSecret({
        id: pendingRotate.id,
        organizationId: selectedOrg.id,
      });
      setPendingRotate(null);
      setRevealedSecret({
        url: pendingRotate.url,
        secret: rotated.secret,
        previousSecretExpiresAt: rotated.previousSecretExpiresAt,
      });
      await refreshEndpoints();
      toast.showToast("Signing secret rotated.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setRotating(false);
    }
  };

  const openEditModal = async (row: WebhookEndpoint) => {
    setForm({
      url: row.url,
      subscribedEvents: row.subscribedEvents?.join(", ") || "",
    });
    try {
      const detail = (await getWebhookEndpoint({
        id: row.id,
      })) as unknown as WebhookEndpoint;
      setShowEdit(detail);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  };

  const columns = [
    {
      key: "url",
      label: "URL",
      render: (v: unknown) => (
        <span className="text-sm font-mono truncate max-w-[250px] block">{String(v)}</span>
      ),
    },
    {
      key: "subscribedEvents",
      label: "Events",
      render: (v: unknown) => {
        const events = v as string[];
        return events?.length > 0 ? (
          events.map((e: string) => (
            <Badge key={e} color="blue" className="mr-1">
              {e}
            </Badge>
          ))
        ) : (
          <span className="text-gray-500">All</span>
        );
      },
    },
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
      key: "createdAt",
      label: "Created",
      render: (v: unknown) => formatFullDate(v as string),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_: unknown, row: WebhookEndpoint) => (
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={`View delivery log for ${row.url}`}
            onClick={() => setDeliveryEndpoint(row)}
            className="text-gray-500 hover:text-gray-700 text-sm"
          >
            <i className="fa-solid fa-list" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Rotate signing secret for ${row.url}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setPendingRotate({ id: row.id, url: row.url })}
            className="text-gray-500 hover:text-gray-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-arrows-rotate" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Edit endpoint ${row.url}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => openEditModal(row)}
            className="text-gray-500 hover:text-gray-700 text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="fa-solid fa-pen" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Delete endpoint ${row.url}`}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
            disabled={!isAdmin}
            onClick={() => setPendingDelete({ id: row.id, url: row.url })}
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
          <h1 className="text-2xl font-bold text-gray-900">Webhook Endpoints</h1>
          <p className="text-sm text-gray-500 mt-1">
            Configure webhooks to receive event notifications.
          </p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={!selectedOrg || !isAdmin}
          title={isAdmin ? undefined : ADMIN_ONLY_HINT}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" /> Add Endpoint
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
            data={endpoints}
            emptyMessage="No webhook endpoints — register an HTTPS URL to receive signed event deliveries."
            emptyAction={
              selectedOrg && isAdmin ? (
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  Add your first endpoint
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Add Webhook Endpoint">
        <WebhookForm
          onSubmit={handleCreate}
          title="Add Endpoint"
          url={form.url}
          subscribedEvents={form.subscribedEvents}
          onFieldChange={(field, value) => setForm({ ...form, [field]: value })}
          onCancel={() => setShowCreate(false)}
          formLoading={formLoading}
        />
      </Modal>
      <Modal open={!!showEdit} onClose={() => setShowEdit(null)} title="Edit Webhook Endpoint">
        <WebhookForm
          onSubmit={handleUpdate}
          title="Save Changes"
          url={form.url}
          subscribedEvents={form.subscribedEvents}
          onFieldChange={(field, value) => setForm({ ...form, [field]: value })}
          onCancel={() => setShowEdit(null)}
          formLoading={formLoading}
        />
      </Modal>

      <SecretOnceModal
        open={!!revealedSecret}
        title={revealedSecret?.previousSecretExpiresAt ? "New Signing Secret" : "Signing Secret"}
        secret={revealedSecret?.secret ?? ""}
        previousSecretExpiresAt={revealedSecret?.previousSecretExpiresAt}
        onClose={() => setRevealedSecret(null)}
      />

      <DeliveryLogModal
        open={!!deliveryEndpoint}
        organizationId={selectedOrg?.id ?? null}
        endpointId={deliveryEndpoint?.id ?? null}
        endpointUrl={deliveryEndpoint?.url ?? ""}
        onClose={() => setDeliveryEndpoint(null)}
      />

      <ConfirmDialog
        open={!!pendingRotate}
        title="Rotate signing secret?"
        message={`A new secret will sign deliveries to ${pendingRotate?.url ?? ""}. The previous secret keeps verifying for 24 hours, then it stops working.`}
        confirmLabel="Rotate secret"
        loading={rotating}
        onConfirm={handleConfirmRotate}
        onClose={() => setPendingRotate(null)}
      />

      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete webhook endpoint?"
        message={`${pendingDelete?.url ?? ""} will stop receiving event notifications. This cannot be undone.`}
        confirmLabel="Delete endpoint"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}

function WebhookForm({
  onSubmit,
  title,
  url,
  subscribedEvents,
  onFieldChange,
  onCancel,
  formLoading,
}: WebhookFormProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Input
        label="URL"
        placeholder="https://your-app.com/webhook"
        value={url}
        onChange={(e) => onFieldChange("url", e.target.value)}
        required
      />
      <Input
        label="Subscribed Events (comma-separated)"
        placeholder="delivered, bounced, provider.down"
        hint="Leave empty to receive all events. Known types: delivered, bounced, complained, opened, clicked, unsubscribed, provider.down."
        value={subscribedEvents}
        onChange={(e) => onFieldChange("subscribedEvents", e.target.value)}
      />
      <div className="flex justify-end gap-3 pt-2">
        <Button variant="secondary" type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={formLoading}>
          {title}
        </Button>
      </div>
    </form>
  );
}
