"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Input, Modal, Select, Textarea, useToast } from "@/components/ui";
import {
  createEmailSchedule,
  getAiConfig,
  getEmailProvider,
  listEmailTemplates,
  listRecipientProfiles,
  updateEmailSchedule,
  type SerializedAiConfig,
  type SerializedRecipientProfile,
} from "@/actions";
import { SCHEDULE_TIMEZONES } from "@/lib/timezones";
import { AI_MAX_USER_INSTRUCTION_CHARS } from "@/lib/ai/config";
import { getAiModel, listAiProviders } from "@/lib/ai/catalog";
import { parseRecipients } from "../email-messages/compose/send-validation";
import { validateAutomationForm, validateScheduleForm } from "./form-validation";
import type { ScheduleRow } from "./display";

const AI_PROVIDER_OVERRIDES = [
  { value: "", label: "Organization default" },
  ...listAiProviders().map((provider) => {
    const model = getAiModel(provider.id, provider.defaultModel);
    return {
      value: provider.id,
      label: `${provider.label} — ${model?.label ?? provider.defaultModel}`,
    };
  }),
];

const CONTEXT_OPTIONS = [
  { key: "purpose", label: "Purpose and audience" },
  { key: "preferences", label: "Communication preferences" },
  { key: "tone", label: "Preferred tone" },
  { key: "instructions", label: "Standing instructions" },
] as const;

type ContextKey = (typeof CONTEXT_OPTIONS)[number]["key"];

interface TemplateOption extends Record<string, unknown> {
  id: string;
  name: string;
}

interface ProviderOption extends Record<string, unknown> {
  id: string;
  displayName: string;
  isEnabled: boolean;
}

interface ScheduleFormState {
  name: string;
  description: string;
  cronExpression: string;
  timeZone: string;
  fromAddress: string;
  toAddresses: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  templateId: string;
  emailProviderId: string;
  status: "active" | "paused";
  maxRuns: string;
  aiEnabled: boolean;
  aiMode: "disabled" | "ask" | "allow";
  aiProvider: string;
  recipientProfileId: string;
  aiContextFields: ContextKey[];
  aiInstruction: string;
}

const EMPTY_FORM: ScheduleFormState = {
  name: "",
  description: "",
  cronExpression: "0 9 * * 1",
  timeZone: "UTC",
  fromAddress: "",
  toAddresses: "",
  subject: "",
  htmlBody: "",
  textBody: "",
  templateId: "",
  emailProviderId: "",
  status: "active",
  maxRuns: "",
  aiEnabled: false,
  aiMode: "disabled",
  aiProvider: "",
  recipientProfileId: "",
  aiContextFields: [],
  aiInstruction: "",
};

function formFromSchedule(schedule: ScheduleRow): ScheduleFormState {
  return {
    name: schedule.name,
    description: schedule.description ?? "",
    cronExpression: schedule.cronExpression,
    timeZone: schedule.timeZone,
    fromAddress: schedule.fromAddress,
    toAddresses: schedule.toAddresses.join(", "),
    subject: schedule.subject ?? "",
    htmlBody: schedule.htmlBody ?? "",
    textBody: schedule.textBody ?? "",
    templateId: schedule.templateId ?? "",
    emailProviderId: schedule.emailProviderId ?? "",
    status: schedule.status === "active" ? "active" : "paused",
    maxRuns: schedule.maxRuns === null ? "" : String(schedule.maxRuns),
    aiEnabled: schedule.aiEnabled,
    aiMode: schedule.aiEnabled ? schedule.aiMode : "disabled",
    aiProvider: schedule.aiProvider ?? "",
    recipientProfileId: schedule.recipientProfileId ?? "",
    aiContextFields: schedule.aiContextFields as ContextKey[],
    aiInstruction: schedule.aiInstruction ?? "",
  };
}

interface ScheduleFormModalProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  editing: ScheduleRow | null;
  onSaved: () => Promise<void>;
}

export function ScheduleFormModal({
  open,
  onClose,
  organizationId,
  editing,
  onSaved,
}: ScheduleFormModalProps) {
  const [form, setForm] = useState<ScheduleFormState>(() =>
    editing ? formFromSchedule(editing) : EMPTY_FORM,
  );
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [aiConfig, setAiConfig] = useState<SerializedAiConfig | null>(null);
  const [profiles, setProfiles] = useState<SerializedRecipientProfile[]>([]);
  const [formError, setFormError] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);

  const toast = useToast();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [templateData, providerData, aiData, profileData] = await Promise.all([
          listEmailTemplates({ organizationId }),
          getEmailProvider({ organizationId }) as Promise<ProviderOption[]>,
          getAiConfig(organizationId),
          listRecipientProfiles(organizationId),
        ]);
        if (cancelled) return;
        setTemplates(templateData.templates as unknown as TemplateOption[]);
        setProviders(providerData.filter((provider) => provider.isEnabled));
        setAiConfig(aiData);
        setProfiles(profileData as unknown as SerializedRecipientProfile[]);
      } catch {
        if (!cancelled) setTemplates([]);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const update = <Key extends keyof ScheduleFormState>(
    key: Key,
    value: ScheduleFormState[Key],
  ): void => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const toggleContextField = (key: ContextKey): void => {
    setForm((current) => ({
      ...current,
      aiContextFields: current.aiContextFields.includes(key)
        ? current.aiContextFields.filter((item) => item !== key)
        : [...current.aiContextFields, key],
    }));
  };

  const toggleAi = (enabled: boolean): void => {
    setForm((current) => ({
      ...current,
      aiEnabled: enabled,
      aiMode: enabled ? (current.aiMode === "disabled" ? "ask" : current.aiMode) : "disabled",
    }));
  };

  const handleSave = async () => {
    setFormError("");
    const recipients = parseRecipients(form.toAddresses);
    const validationError =
      validateScheduleForm(form, recipients, { aiEnabled: form.aiEnabled }) ??
      validateAutomationForm(form);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    const maxRuns = form.maxRuns.trim() ? Number(form.maxRuns.trim()) : null;
    const aiEnabled = form.aiEnabled && aiConfig !== null && aiConfig.mode !== "disabled";
    const automation = {
      aiEnabled,
      aiMode: aiEnabled
        ? form.aiMode === "disabled"
          ? "ask"
          : form.aiMode
        : ("disabled" as const),
      aiProvider: aiEnabled && form.aiProvider ? form.aiProvider : null,
      aiContextFields: aiEnabled ? form.aiContextFields : [],
      aiInstruction: aiEnabled && form.aiInstruction.trim() ? form.aiInstruction.trim() : null,
      recipientProfileId: aiEnabled && form.recipientProfileId ? form.recipientProfileId : null,
    };
    const shared = {
      name: form.name.trim(),
      cronExpression: form.cronExpression.trim(),
      timeZone: form.timeZone,
      fromAddress: form.fromAddress.trim(),
      toAddresses: recipients,
      subject: form.subject.trim(),
      status: form.status,
    };

    setSaving(true);
    try {
      if (editing) {
        await updateEmailSchedule({
          ...shared,
          ...automation,
          id: editing.id,
          organizationId,
          description: form.description.trim() || null,
          htmlBody: form.aiEnabled ? null : form.htmlBody.trim() || null,
          textBody: form.aiEnabled ? null : form.textBody.trim() || null,
          templateId: form.templateId || null,
          emailProviderId: form.emailProviderId || null,
          maxRuns,
        });
      } else {
        await createEmailSchedule({
          ...shared,
          organizationId,
          aiEnabled: automation.aiEnabled,
          aiMode: automation.aiMode,
          aiProvider: automation.aiProvider ?? undefined,
          aiContextFields: automation.aiContextFields,
          aiInstruction: automation.aiInstruction ?? undefined,
          recipientProfileId: automation.recipientProfileId ?? undefined,
          description: form.description.trim() || undefined,
          htmlBody: form.aiEnabled ? undefined : form.htmlBody.trim() || undefined,
          textBody: form.aiEnabled ? undefined : form.textBody.trim() || undefined,
          templateId: form.templateId || undefined,
          emailProviderId: form.emailProviderId || undefined,
          maxRuns: maxRuns ?? undefined,
        });
      }
      await onSaved();
      toast.showToast(editing ? "Schedule updated." : "Schedule created.");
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
      title={editing ? "Edit schedule" : "Create schedule"}
      className="max-w-3xl"
    >
      <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Input
          label="Name"
          placeholder="Weekly product digest"
          value={form.name}
          onChange={(event) => update("name", event.target.value)}
          required
        />
        <Textarea
          label="Description (optional)"
          rows={2}
          placeholder="What this schedule sends and who receives it"
          value={form.description}
          onChange={(event) => update("description", event.target.value)}
        />
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            label="Cron expression"
            placeholder="0 9 * * 1"
            value={form.cronExpression}
            onChange={(event) => update("cronExpression", event.target.value)}
            hint="minute hour day-of-month month weekday — ranges and lists allowed (0 9 * * 1-5 = weekdays at 09:00)"
            required
          />
          <Select
            label="Time zone"
            value={form.timeZone}
            onChange={(event) => update("timeZone", event.target.value)}
          >
            {SCHEDULE_TIMEZONES.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </Select>
        </div>
        <Input
          label="From address"
          type="email"
          placeholder="news@acme.dev"
          value={form.fromAddress}
          onChange={(event) => update("fromAddress", event.target.value)}
          required
        />
        <Textarea
          label="Recipients"
          rows={2}
          placeholder="subscriber@example.com, teammate@acme.dev"
          value={form.toAddresses}
          onChange={(event) => update("toAddresses", event.target.value)}
          required
        />
        <p className="-mt-2 text-xs text-gray-500">
          Comma, semicolon, or newline separated — up to 50 recipients.
        </p>
        <Input
          label="Subject"
          placeholder="Your weekly digest"
          value={form.subject}
          onChange={(event) => update("subject", event.target.value)}
          required
        />
        {!form.aiEnabled && (
          <>
            <Textarea
              label="HTML body"
              rows={6}
              placeholder="<p>Hello {{name}}, here is this week's update…</p>"
              value={form.htmlBody}
              onChange={(event) => update("htmlBody", event.target.value)}
            />
            <Textarea
              label="Text body (optional)"
              rows={4}
              placeholder="Hello {{name}}, here is this week's update…"
              value={form.textBody}
              onChange={(event) => update("textBody", event.target.value)}
            />
          </>
        )}
        <div className="space-y-3 rounded-lg border border-gray-200 p-4">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 rounded border-gray-300 text-[var(--color-accent)] focus:ring-[var(--color-accent)]"
              checked={form.aiEnabled}
              disabled={!aiConfig || aiConfig.mode === "disabled"}
              onChange={(event) => toggleAi(event.target.checked)}
            />
            <span>
              <span className="block text-sm font-medium text-gray-900">
                Write each run with AI
              </span>
              <span className="block text-xs text-gray-500">
                The AI writes the subject and body of every run from the recipient profile you
                choose. Recipients, sender, provider and cadence stay fixed.
              </span>
            </span>
          </label>

          {(!aiConfig || aiConfig.mode === "disabled") && (
            <Alert variant="info">
              AI assistance is disabled for this organization. An admin can enable it in Settings →
              AI assistant.
            </Alert>
          )}

          {form.aiEnabled && (
            <>
              <Select
                label="Send mode"
                value={form.aiMode}
                onChange={(event) =>
                  update("aiMode", event.target.value === "allow" ? "allow" : "ask")
                }
              >
                <option value="ask">Ask for approval before each send (recommended)</option>
                <option value="allow">
                  Send automatically — only when the organization allows it
                </option>
              </Select>
              <Select
                label="AI provider"
                value={form.aiProvider}
                onChange={(event) => update("aiProvider", event.target.value)}
              >
                {AI_PROVIDER_OVERRIDES.map((provider) => (
                  <option key={provider.value || "default"} value={provider.value}>
                    {provider.label}
                  </option>
                ))}
              </Select>
              <Select
                label="Recipient profile"
                value={form.recipientProfileId}
                onChange={(event) => update("recipientProfileId", event.target.value)}
              >
                <option value="">Choose a profile…</option>
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </Select>
              <fieldset>
                <legend className="text-sm font-medium text-gray-700">
                  Profile fields shared with the model
                </legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {CONTEXT_OPTIONS.map((option) => (
                    <label
                      key={option.key}
                      className="flex items-center gap-2 text-sm text-gray-700"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-gray-300 text-[var(--color-accent)] focus:ring-[var(--color-accent)]"
                        checked={form.aiContextFields.includes(option.key)}
                        onChange={() => toggleContextField(option.key)}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  Only the fields you tick are sent to the model. Everything else stays out of the
                  prompt.
                </p>
              </fieldset>
              <Textarea
                label="Standing instruction (optional)"
                rows={3}
                maxLength={AI_MAX_USER_INSTRUCTION_CHARS}
                placeholder="Write a short, friendly update that highlights this week's release."
                value={form.aiInstruction}
                onChange={(event) => update("aiInstruction", event.target.value)}
              />
              <Alert variant="warning" title="Generation is checked, not trusted">
                If the AI fails or returns an unusable draft, the run is recorded as failed and
                nothing is sent. The stored static body is removed while AI writing is on.
              </Alert>
            </>
          )}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Select
            label="Template"
            value={form.templateId}
            onChange={(event) => update("templateId", event.target.value)}
          >
            <option value="">System default</option>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </Select>
          <Select
            label="Provider"
            value={form.emailProviderId}
            onChange={(event) => update("emailProviderId", event.target.value)}
          >
            <option value="">Automatic routing</option>
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.displayName}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Select
            label="Status"
            value={form.status}
            onChange={(event) =>
              update("status", event.target.value === "paused" ? "paused" : "active")
            }
          >
            <option value="active">Active — runs on schedule</option>
            <option value="paused">Paused — saved, does not run</option>
          </Select>
          <Input
            label="Max runs (optional)"
            type="number"
            min={1}
            placeholder="Unlimited"
            value={form.maxRuns}
            onChange={(event) => update("maxRuns", event.target.value)}
            hint="The schedule completes after this many runs"
          />
        </div>
        <Alert variant="info" title="Content is captured at send time">
          Variables like {"{{name}}"} and {"{{company}}"} are filled in each time the schedule runs.
        </Alert>
        <div className="flex items-center justify-end gap-3 border-t border-gray-100 pt-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave} loading={saving}>
            {editing ? "Update schedule" : "Create schedule"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
