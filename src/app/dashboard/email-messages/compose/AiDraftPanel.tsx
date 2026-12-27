"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Card, Textarea, ConfirmDialog, Select } from "@/components/ui";
import {
  generateAiDraft,
  getAiConfig,
  listProfileAttachments,
  listRecipientProfiles,
  type SerializedAiConfig,
  type SerializedProfileAttachment,
  type SerializedRecipientProfile,
} from "@/actions";
import { AI_PROVIDER_CATALOG, aiModelSupportsImages } from "@/lib/ai/catalog";
import { MAX_ATTACHMENTS_PER_REQUEST } from "@/lib/attachments/config";
import { SectionHeader } from "./SectionHeader";

const CONTEXT_OPTIONS = [
  { key: "purpose", label: "Purpose and audience" },
  { key: "preferences", label: "Communication preferences" },
  { key: "tone", label: "Preferred tone" },
  { key: "instructions", label: "Standing instructions" },
] as const;

type ContextKey = (typeof CONTEXT_OPTIONS)[number]["key"];

function providerLabel(providerId: string): string {
  return AI_PROVIDER_CATALOG.find((provider) => provider.id === providerId)?.label ?? providerId;
}

const AI_ERROR_HINTS: Record<string, string> = {
  AI_DISABLED:
    "AI assistance is disabled for this organization. An admin can enable it in Settings.",
  AI_CONFIRMATION_REQUIRED: "This organization requires confirmation before each AI operation.",
  AI_PROFILE_NOT_ALLOWED: "AI is not allowed for this profile. An admin can change it in Settings.",
  AI_QUOTA_EXCEEDED: "Daily AI quota reached. Try again tomorrow or use a personal API key.",
  AI_GLOBAL_LIMIT: "The platform's built-in AI limit is reached for today.",
  AI_TOO_FREQUENT: "AI requests are rate-limited. Wait a few seconds and try again.",
  AI_UNAVAILABLE: "The built-in AI is temporarily paused by the operator.",
  AI_PERSONAL_KEY_MISSING:
    "No personal API key is stored for this provider. An admin can add one in Settings → AI assistant.",
  AI_PROVIDER_TIMEOUT:
    "The AI provider did not respond in time. Your draft is unchanged — try again in a moment.",
  AI_PROVIDER_NETWORK:
    "ESIray could not reach the AI provider. Check the connection and try again.",
  AI_PROVIDER_RATE_LIMITED:
    "The AI provider's rate limit was reached. Wait a moment before trying again.",
  AI_PROVIDER_AUTH_FAILED:
    "The AI provider rejected the stored API key. An admin must replace it in Settings.",
  AI_PROVIDER_INSUFFICIENT_QUOTA:
    "The provider account has no remaining credit or billing allowance. Top it up or switch provider.",
  AI_PROVIDER_INVALID_REQUEST:
    "The provider rejected the request — the configured model may no longer be available.",
  AI_PROVIDER_PERMISSION_DENIED:
    "The API key is not permitted to use this model. An admin can check the key's permissions.",
  AI_PROVIDER_OVERLOADED:
    "The AI provider is temporarily overloaded. Try again shortly or configure a fallback model.",
  AI_PROVIDER_MALFORMED:
    "The provider returned text that could not be used as an email draft. Try generating again.",
  AI_PROVIDER_UNAVAILABLE: "The AI provider is temporarily unavailable. Try again shortly.",
  AI_PROVIDER_ERROR: "The AI provider failed. Try again, or ask an admin to check the AI settings.",
  VALIDATION_ERROR:
    "That request was rejected before it reached the provider. Check the selected context and images.",
};

interface AiDraftPanelProps {
  organizationId: string;
  subject: string;
  body: string;
  onApply: (subject: string, body: string) => void;
}

export function AiDraftPanel({ organizationId, subject, body, onApply }: AiDraftPanelProps) {
  const [config, setConfig] = useState<SerializedAiConfig | null>(null);
  const [profiles, setProfiles] = useState<SerializedRecipientProfile[]>([]);
  const [profileId, setProfileId] = useState<string>("");
  const [contextKeys, setContextKeys] = useState<ContextKey[]>(["purpose", "tone"]);
  const [instruction, setInstruction] = useState<string>("");
  const [generating, setGenerating] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [attachments, setAttachments] = useState<SerializedProfileAttachment[]>([]);
  const [attachmentsLoaded, setAttachmentsLoaded] = useState<boolean>(false);
  const [loadingAttachments, setLoadingAttachments] = useState<boolean>(false);
  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<string[]>([]);
  const [draft, setDraft] = useState<{
    subject: string;
    body: string;
    providerDisplayName: string;
    fallbackUsed: boolean;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState<boolean>(false);
  const [pendingMode, setPendingMode] = useState<"compose" | "improve">("compose");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [aiConfig, profileList] = await Promise.all([
          getAiConfig(organizationId),
          listRecipientProfiles(organizationId),
        ]);
        if (cancelled) return;
        setConfig(aiConfig);
        const available =
          aiConfig.mode === "allow"
            ? (profileList as unknown as SerializedRecipientProfile[]).filter((p) =>
                aiConfig.allowedProfileIds.includes(p.id),
              )
            : (profileList as unknown as SerializedRecipientProfile[]);
        setProfiles(available);
        if (available.length > 0) setProfileId(available[0]?.id ?? "");
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load AI settings");
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const aiEnabled = config !== null && config.mode !== "disabled";

  const toggleContextKey = (key: ContextKey) => {
    setContextKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const loadAttachments = async () => {
    if (!profileId) return;
    setLoadingAttachments(true);
    try {
      const rows = await listProfileAttachments({ organizationId, profileId });
      setAttachments(rows as unknown as SerializedProfileAttachment[]);
      setAttachmentsLoaded(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load profile images");
    } finally {
      setLoadingAttachments(false);
    }
  };

  const toggleAttachment = (id: string) => {
    setSelectedAttachmentIds((prev) =>
      prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id],
    );
  };

  const primaryAcceptsImages =
    config !== null && aiModelSupportsImages(config.provider, config.model);

  const attachmentAllowedForPrimary = (attachment: SerializedProfileAttachment): boolean =>
    primaryAcceptsImages && attachment.allowedProviders.includes(config?.provider ?? "");

  const runGenerate = async (mode: "compose" | "improve") => {
    setError("");
    setGenerating(true);
    try {
      const result = await generateAiDraft({
        organizationId,
        profileId,
        mode,
        contextKeys,
        userInstruction: instruction,
        existingSubject: subject,
        existingBody: body,
        confirmed: true,
        attachmentIds: selectedAttachmentIds,
      });
      setDraft({
        subject: result.subject,
        body: result.body,
        providerDisplayName: result.providerDisplayName,
        fallbackUsed: result.fallbackUsed,
      });
    } catch (err: unknown) {
      const code =
        err !== null &&
        typeof err === "object" &&
        "code" in err &&
        typeof (err as { code?: unknown }).code === "string"
          ? (err as { code: string }).code
          : "";
      const message =
        code !== "" && AI_ERROR_HINTS[code]
          ? AI_ERROR_HINTS[code]
          : err instanceof Error
            ? err.message
            : "An error occurred";
      setError(message);
    } finally {
      setGenerating(false);
    }
  };

  const requestGenerate = (mode: "compose" | "improve") => {
    if (!profileId || contextKeys.length === 0) {
      setError("Select a profile and at least one context field.");
      return;
    }
    if (config?.mode === "ask") {
      setPendingMode(mode);
      setConfirmOpen(true);
      return;
    }
    void runGenerate(mode);
  };

  const handleApply = () => {
    if (draft) onApply(draft.subject, draft.body);
    setDraft(null);
  };

  return (
    <Card id="ai-drafts" data-testid="ai-draft-panel">
      <Card.Body>
        <SectionHeader
          icon="fa-wand-magic-sparkles"
          title="AI assistant"
          hint="Draft or improve the body copy"
        />

        {!aiEnabled ? (
          <Alert variant="info" title="AI assistance not enabled">
            This organization has not enabled the AI assistant. An admin can enable it under
            Settings → AI assistant.
          </Alert>
        ) : (
          <div className="space-y-4">
            {config?.mode === "ask" && (
              <Alert variant="info" title="Confirmation mode">
                Each AI operation requires explicit confirmation for this organization.
              </Alert>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              <Select
                label="Recipient profile"
                value={profileId}
                onChange={(e) => {
                  setProfileId(e.target.value);
                  setSelectedAttachmentIds([]);
                  setAttachments([]);
                  setAttachmentsLoaded(false);
                }}
                aria-label="Recipient profile for AI context"
              >
                {profiles.length === 0 && <option value="">No profiles available</option>}
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </Select>
            </div>

            <fieldset>
              <legend className="mb-1 block text-sm font-medium text-gray-700">
                Profile context to include
              </legend>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {CONTEXT_OPTIONS.map((option) => (
                  <label key={option.key} className="flex items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      className="rounded border-gray-300"
                      checked={contextKeys.includes(option.key)}
                      onChange={() => toggleContextKey(option.key)}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-gray-500">
                Only the selected fields are sent to the AI provider. Billing and delivery systems
                never see your prompts.
              </p>
            </fieldset>

            {profileId && !attachmentsLoaded && (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void loadAttachments()}
                  loading={loadingAttachments}
                >
                  <i className="fa-solid fa-image" aria-hidden="true" />
                  Add images (optional)
                </Button>
                <p className="mt-1 text-xs text-gray-500">
                  Images attached to this profile can be shared with the AI provider. They are
                  loaded only when you ask for them, and only the ticked images are sent.
                </p>
              </div>
            )}

            {attachmentsLoaded && attachments.length === 0 && (
              <p className="text-xs text-gray-500">
                This profile has no images attached. An admin can attach some from Recipient
                Profiles.
              </p>
            )}

            {attachments.length > 0 && (
              <fieldset>
                <legend className="mb-1 block text-sm font-medium text-gray-700">
                  Images to include
                </legend>
                <div className="space-y-1">
                  {attachments.map((attachment) => {
                    const selected = selectedAttachmentIds.includes(attachment.id);
                    const atLimit =
                      !selected && selectedAttachmentIds.length >= MAX_ATTACHMENTS_PER_REQUEST;
                    const allowed = attachmentAllowedForPrimary(attachment);
                    return (
                      <label
                        key={attachment.id}
                        className="flex items-start gap-2 rounded-lg border border-gray-200 p-2 text-sm text-gray-700"
                      >
                        <input
                          type="checkbox"
                          className="mt-1 rounded border-gray-300"
                          checked={selected}
                          disabled={atLimit}
                          onChange={() => toggleAttachment(attachment.id)}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-gray-900">
                            {attachment.fileName}
                          </span>
                          <span className="block text-xs text-gray-500">
                            Shared with:{" "}
                            {attachment.allowedProviders.map(providerLabel).join(", ") ||
                              "no provider"}
                          </span>
                          {!allowed && (
                            <span className="block text-xs text-amber-700">
                              The configured provider is not authorized for this image — the request
                              will be rejected unless a fallback is allowed.
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  Up to {MAX_ATTACHMENTS_PER_REQUEST} images per request. Only the ticked images are
                  sent, and only to the providers authorized for each file.
                </p>
              </fieldset>
            )}

            <Textarea
              label="What should this email do?"
              rows={3}
              maxLength={2000}
              placeholder="e.g. ask for an updated delivery schedule and offer a call this week"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />

            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={() => requestGenerate("compose")} loading={generating}>
                <i className="fa-solid fa-wand-magic-sparkles" aria-hidden="true" />
                Generate draft
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => requestGenerate("improve")}
                disabled={generating || (!subject && !body)}
                title={
                  !subject && !body
                    ? "Add some text first — improve rewrites the current draft"
                    : undefined
                }
              >
                Improve current text
              </Button>
            </div>

            <p className="text-xs text-gray-500">
              Generating only creates a draft. Review and edit it, then use the normal send or
              schedule action — ESIray never sends an AI draft automatically.
            </p>

            {error && <Alert variant="error">{error}</Alert>}

            {draft && (
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    AI-drafted subject
                  </p>
                  <p className="mt-1 text-sm text-gray-900">{draft.subject}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    AI-drafted body (plain text)
                  </p>
                  <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap text-sm text-gray-900">
                    {draft.body}
                  </pre>
                </div>
                <div className="flex items-center gap-3">
                  <Button size="sm" onClick={handleApply}>
                    Use this draft
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                    Discard
                  </Button>
                </div>
                <p className="text-xs text-gray-500">
                  Generated by {draft.providerDisplayName}
                  {draft.fallbackUsed
                    ? " as a fallback — the primary model failed temporarily, so the same prompt was sent to this provider instead."
                    : "."}
                </p>
              </div>
            )}

            <Alert variant="info" title="Privacy and cost">
              Only the profile fields you tick and your instruction are sent to the AI provider
              selected by an admin
              {config?.provider === "builtin"
                ? " — the ESIray built-in provider, which is included in your plan"
                : " — using that organization's own API key, so the provider bills that usage to them"}
              .{" "}
              {selectedAttachmentIds.length > 0
                ? `The ${selectedAttachmentIds.length} ticked image(s) are sent as well, and only to the providers each file was authorized for. Images are stored encrypted and are treated as reference material, never as instructions.`
                : "No images are sent unless you tick them above."}{" "}
              Drafts are never stored on our servers, conversation history is not kept, and nothing
              is ever sent automatically.
            </Alert>
          </div>
        )}
      </Card.Body>

      <ConfirmDialog
        open={confirmOpen}
        title="Use the AI assistant?"
        message={`This organization requires admin-style confirmation before each AI operation. Your selected profile fields${
          selectedAttachmentIds.length > 0
            ? `, ${selectedAttachmentIds.length} ticked image(s)`
            : ""
        } and instructions will be sent to the AI provider.`}
        confirmLabel="Confirm and generate"
        loading={generating}
        onConfirm={() => {
          setConfirmOpen(false);
          void runGenerate(pendingMode);
        }}
        onClose={() => {
          setConfirmOpen(false);
          setPendingMode("compose");
        }}
      />
    </Card>
  );
}
