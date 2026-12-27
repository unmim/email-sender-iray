"use client";

import { useState } from "react";
import { Alert, Button, Input, Modal, Textarea, useToast } from "@/components/ui";
import { createEmailTemplate, updateEmailTemplate } from "@/actions";
import { type TemplateRow, VARIABLE_HELP } from "./display";

const EMPTY_FORM = { name: "", subject: "", htmlBody: "", textBody: "" };

interface TemplateFormModalProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  editing: TemplateRow | null;
  onSaved: () => Promise<void>;
  onPreviewDraft: (htmlBody: string, textBody: string) => void;
}

export function TemplateFormModal({
  open,
  onClose,
  organizationId,
  editing,
  onSaved,
  onPreviewDraft,
}: TemplateFormModalProps) {
  const [form, setForm] = useState(() =>
    editing
      ? {
          name: editing.name,
          subject: editing.subject ?? "",
          htmlBody: editing.htmlBody,
          textBody: editing.textBody ?? "",
        }
      : EMPTY_FORM,
  );
  const [formError, setFormError] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);

  const toast = useToast();

  const handleSave = async () => {
    setFormError("");
    setSaving(true);
    try {
      if (editing) {
        await updateEmailTemplate({
          id: editing.id,
          organizationId,
          name: form.name,
          subject: form.subject || null,
          htmlBody: form.htmlBody,
          textBody: form.textBody || null,
        });
      } else {
        await createEmailTemplate({
          organizationId,
          name: form.name,
          subject: form.subject || undefined,
          htmlBody: form.htmlBody,
          textBody: form.textBody || undefined,
        });
      }
      await onSaved();
      toast.showToast(editing ? "Template updated." : "Template created.");
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit template" : "Create template"}
      className="max-w-3xl"
    >
      <div className="space-y-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Input
          label="Name"
          placeholder="Welcome Email"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          required
        />
        <Input
          label="Default subject (optional — prefilled into compose)"
          placeholder="Welcome to {{company}}"
          value={form.subject}
          onChange={(e) => setForm({ ...form, subject: e.target.value })}
        />
        <Textarea
          label="HTML (must contain {{content}})"
          rows={10}
          placeholder={'<div style="...">{{content}}</div>'}
          value={form.htmlBody}
          onChange={(e) => setForm({ ...form, htmlBody: e.target.value })}
          className="font-mono"
        />
        <Textarea
          label="Plain text (optional — must contain {{content}} if set)"
          rows={4}
          placeholder="Plain-text version (optional)"
          value={form.textBody}
          onChange={(e) => setForm({ ...form, textBody: e.target.value })}
          className="font-mono"
        />
        <Alert variant="info" title="Variables">
          {VARIABLE_HELP}
        </Alert>
        <div className="flex items-center justify-end gap-3 border-t border-gray-100 pt-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={() => onPreviewDraft(form.htmlBody, form.textBody)}>
            <i className="fa-solid fa-eye" aria-hidden="true" />
            Preview draft
          </Button>
          <Button onClick={handleSave} loading={saving}>
            {editing ? "Update template" : "Create template"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
