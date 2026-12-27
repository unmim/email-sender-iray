"use client";

import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Table,
  Alert,
  LoadingState,
  ConfirmDialog,
  useToast,
} from "@/components/ui";
import {
  listOrganizations,
  listEmailTemplates,
  previewEmailTemplate,
  deleteEmailTemplate,
  duplicateEmailTemplate,
} from "@/actions";
import { formatFullDate, formatRelativeTime } from "@/lib/format";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { type OrganizationRow, type TemplateRow } from "./display";
import { ActionButton } from "./ActionButton";
import { DefaultTemplateCard } from "./DefaultTemplateCard";
import { TemplateFormModal } from "./TemplateFormModal";
import { TemplatePreviewModal } from "./TemplatePreviewModal";

const SELECT_CLASSES =
  "rounded-lg border border-gray-300 bg-white pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:border-transparent";

interface PreviewState {
  open: boolean;
  title: string;
  html: string;
  text: string;
  loading: boolean;
}

const CLOSED_PREVIEW: PreviewState = {
  open: false,
  title: "",
  html: "",
  text: "",
  loading: false,
};

export default function TemplatesPage() {
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<OrganizationRow | null>(null);
  const [defaultTemplate, setDefaultTemplate] = useState<TemplateRow | null>(null);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editing, setEditing] = useState<TemplateRow | null>(null);
  const [preview, setPreview] = useState<PreviewState>(CLOSED_PREVIEW);
  const [pendingDelete, setPendingDelete] = useState<TemplateRow | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);

  const loadTemplates = async (orgId: string) => {
    try {
      setLoading(true);
      const data = await listEmailTemplates({ organizationId: orgId });
      setDefaultTemplate(data.defaultTemplate as unknown as TemplateRow | null);
      setTemplates(data.templates as unknown as TemplateRow[]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const init = async () => {
      try {
        const data = (await listOrganizations()) as unknown as OrganizationRow[];
        setOrgs(data);
        if (data.length > 0 && data[0]) {
          setSelectedOrg(data[0]);
          await loadTemplates(data[0].id);
        } else {
          setLoading(false);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "An error occurred");
        setLoading(false);
      }
    };
    init();
  }, []);

  const handleOrgChange = async (orgId: string) => {
    const org = selectCurrentOrganization(orgs, orgId);
    setSelectedOrg(org);
    if (org) await loadTemplates(org.id);
  };

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (template: TemplateRow) => {
    setEditing(template);
    setFormOpen(true);
  };

  const openPreview = async (title: string, request: Promise<{ html: string; text: string }>) => {
    setPreview({ open: true, title, html: "", text: "", loading: true });
    try {
      const result = await request;
      setPreview((prev) => ({ ...prev, html: result.html, text: result.text, loading: false }));
    } catch (err: unknown) {
      setPreview(CLOSED_PREVIEW);
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  };

  const handlePreviewTemplate = (template: TemplateRow) => {
    if (!selectedOrg) return;
    void openPreview(
      template.name,
      previewEmailTemplate({ organizationId: selectedOrg.id, templateId: template.id }),
    );
  };

  const handlePreviewDraft = (htmlBody: string, textBody: string) => {
    if (!selectedOrg) return;
    void openPreview(
      "Draft preview",
      previewEmailTemplate({
        organizationId: selectedOrg.id,
        htmlBody: htmlBody || undefined,
        textBody: textBody || undefined,
      }),
    );
  };

  const handleSaved = async () => {
    if (selectedOrg) await loadTemplates(selectedOrg.id);
  };

  const handleConfirmDelete = async () => {
    if (!selectedOrg || !pendingDelete) return;
    setDeleting(true);
    try {
      await deleteEmailTemplate({
        id: pendingDelete.id,
        organizationId: selectedOrg.id,
      });
      setPendingDelete(null);
      await loadTemplates(selectedOrg.id);
      toast.showToast("Template deleted.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  const handleDuplicate = async (template: TemplateRow) => {
    if (!selectedOrg) return;
    try {
      await duplicateEmailTemplate({ id: template.id, organizationId: selectedOrg.id });
      await loadTemplates(selectedOrg.id);
      toast.showToast("Template duplicated.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  };

  const columns = [
    {
      key: "name",
      label: "Template",
      render: (_v: unknown, row: TemplateRow) => (
        <div className="max-w-[320px]">
          <p className="truncate font-medium text-gray-900">{row.name}</p>
          {row.subject ? (
            <p className="truncate text-xs text-gray-500">{row.subject}</p>
          ) : (
            <p className="text-xs text-gray-500">No default subject</p>
          )}
        </div>
      ),
    },
    {
      key: "updatedAt",
      label: "Updated",
      render: (v: unknown) =>
        v ? (
          <span className="text-gray-600" title={formatFullDate(String(v))}>
            {formatRelativeTime(String(v))}
          </span>
        ) : (
          <span className="text-gray-500">—</span>
        ),
    },
    {
      key: "id",
      label: "Actions",
      render: (_v: unknown, row: TemplateRow) => (
        <div className="flex items-center gap-1">
          <ActionButton icon="fa-eye" label="Preview" onClick={() => handlePreviewTemplate(row)} />
          <ActionButton
            icon="fa-pen"
            label="Edit"
            onClick={() => openEdit(row)}
            disabled={!isAdmin}
            hint={ADMIN_ONLY_HINT}
          />
          <ActionButton
            icon="fa-copy"
            label="Duplicate"
            onClick={() => handleDuplicate(row)}
            disabled={!isAdmin}
            hint={ADMIN_ONLY_HINT}
          />
          <ActionButton
            icon="fa-trash"
            label="Delete"
            danger
            onClick={() => setPendingDelete(row)}
            disabled={!isAdmin}
            hint={ADMIN_ONLY_HINT}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Email Templates</h1>
          <p className="text-sm text-gray-500 mt-1">
            Reusable wrappers for your message content. Sends without a selection use the default
            template.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {orgs.length > 1 && (
            <div className="relative">
              <i className="fa-solid fa-building absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400" />
              <select
                value={selectedOrg?.id ?? ""}
                onChange={(e) => handleOrgChange(e.target.value)}
                className={`${SELECT_CLASSES} min-w-[180px]`}
                aria-label="Organization"
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Button
            onClick={openCreate}
            disabled={!isAdmin}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
          >
            <i className="fa-solid fa-plus" aria-hidden="true" />
            Create template
          </Button>
        </div>
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      {loading ? (
        <LoadingState className="py-16" />
      ) : (
        <>
          {defaultTemplate && (
            <DefaultTemplateCard template={defaultTemplate} onPreview={handlePreviewTemplate} />
          )}

          <Card>
            <Card.Header className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-gray-900">Custom templates</h2>
              {templates.length > 0 && <Badge color="gray">{templates.length}</Badge>}
            </Card.Header>
            <Card.Body>
              {templates.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <i
                    className="fa-regular fa-file-lines text-3xl text-gray-200"
                    aria-hidden="true"
                  />
                  <p className="text-sm text-gray-500">No custom templates yet.</p>
                  <p className="text-xs text-gray-500">
                    Create one to reuse headers, footers and branding across your sends.
                  </p>
                  {isAdmin && (
                    <Button variant="outline" size="sm" onClick={openCreate} className="mt-2">
                      <i className="fa-solid fa-plus" aria-hidden="true" />
                      Create template
                    </Button>
                  )}
                </div>
              ) : (
                <Table columns={columns} data={templates} />
              )}
            </Card.Body>
          </Card>
        </>
      )}

      {formOpen && selectedOrg && (
        <TemplateFormModal
          open={formOpen}
          onClose={() => setFormOpen(false)}
          organizationId={selectedOrg.id}
          editing={editing}
          onSaved={handleSaved}
          onPreviewDraft={handlePreviewDraft}
        />
      )}

      <TemplatePreviewModal
        open={preview.open}
        onClose={() => setPreview(CLOSED_PREVIEW)}
        title={preview.title}
        html={preview.html}
        text={preview.text}
        loading={preview.loading}
      />

      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete template?"
        message={`"${pendingDelete?.name ?? ""}" will be permanently deleted. Sends that referenced it fall back to the system default template. This cannot be undone.`}
        confirmLabel="Delete template"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
