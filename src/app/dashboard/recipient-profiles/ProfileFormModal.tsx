"use client";

import { useState } from "react";
import { Alert, Button, Input, Modal, Textarea, useToast } from "@/components/ui";
import { createRecipientProfile, updateRecipientProfile } from "@/actions";
import { type ProfileRow } from "./display";

const EMPTY_FORM = { name: "", purpose: "", preferences: "", tone: "", instructions: "" };

interface ProfileFormModalProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  editing: ProfileRow | null;
  onSaved: () => Promise<void>;
}

export function ProfileFormModal({
  open,
  onClose,
  organizationId,
  editing,
  onSaved,
}: ProfileFormModalProps) {
  const [form, setForm] = useState(() =>
    editing
      ? {
          name: editing.name,
          purpose: editing.purpose ?? "",
          preferences: editing.preferences ?? "",
          tone: editing.tone ?? "",
          instructions: editing.instructions ?? "",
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
        await updateRecipientProfile({
          id: editing.id,
          organizationId,
          name: form.name,
          purpose: form.purpose || null,
          preferences: form.preferences || null,
          tone: form.tone || null,
          instructions: form.instructions || null,
        });
      } else {
        await createRecipientProfile({
          organizationId,
          name: form.name,
          purpose: form.purpose || undefined,
          preferences: form.preferences || undefined,
          tone: form.tone || undefined,
          instructions: form.instructions || undefined,
        });
      }
      await onSaved();
      toast.showToast(editing ? "Profile updated." : "Profile created.");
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
      title={editing ? "Edit recipient profile" : "Create recipient profile"}
      className="max-w-3xl"
    >
      <div className="space-y-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Input
          label="Name"
          placeholder="Acme Corp CSR team"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          required
        />
        <Textarea
          label="Purpose and audience (optional)"
          rows={3}
          placeholder="Who this recipient is and why you email them"
          value={form.purpose}
          onChange={(e) => setForm({ ...form, purpose: e.target.value })}
        />
        <Textarea
          label="Communication preferences (optional)"
          rows={3}
          placeholder="e.g. prefers concise updates, no attachments on Mondays"
          value={form.preferences}
          onChange={(e) => setForm({ ...form, preferences: e.target.value })}
        />
        <Textarea
          label="Preferred tone (optional)"
          rows={2}
          placeholder="e.g. warm but formal"
          value={form.tone}
          onChange={(e) => setForm({ ...form, tone: e.target.value })}
        />
        <Textarea
          label="Standing instructions (optional)"
          rows={3}
          placeholder="Always include the project code in the subject line…"
          value={form.instructions}
          onChange={(e) => setForm({ ...form, instructions: e.target.value })}
        />
        <Alert variant="info" title="Used for AI drafting only">
          Profiles never affect delivery. Selected fields are sent to the AI provider only when you
          generate a draft in Compose.
        </Alert>
        <div className="flex items-center justify-end gap-3 border-t border-gray-100 pt-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave} loading={saving}>
            {editing ? "Update profile" : "Create profile"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
