"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Alert, Badge, Card, useToast } from "@/components/ui";
import {
  getAiConfig,
  listRecipientProfiles,
  updateAiConfig,
  type SerializedAiConfig,
  type SerializedRecipientProfile,
} from "@/actions";
import { ADMIN_ONLY_HINT } from "@/lib/org-role";
import { AiProviderSettings, type AiConfigPatch } from "./AiProviderSettings";

const MODE_OPTIONS = [
  {
    value: "disabled",
    label: "Disabled",
    description: "The AI assistant is off for this organization.",
  },
  {
    value: "ask",
    label: "Ask every time",
    description: "Members must confirm before each AI operation in Compose.",
  },
  {
    value: "allow",
    label: "Allowed profiles only",
    description: "AI is allowed without confirmation for the profiles selected below.",
  },
] as const;

interface AiAssistantCardProps {
  organizationId: string;
  isAdmin: boolean;
}

export function AiAssistantCard({ organizationId, isAdmin }: AiAssistantCardProps) {
  const [config, setConfig] = useState<SerializedAiConfig | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [profiles, setProfiles] = useState<SerializedRecipientProfile[]>([]);

  const toast = useToast();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        const [aiConfig, profileList] = await Promise.all([
          getAiConfig(organizationId),
          listRecipientProfiles(organizationId),
        ]);
        if (cancelled) return;
        setConfig(aiConfig);
        setProfiles(profileList as unknown as SerializedRecipientProfile[]);
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load AI settings");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const reload = useCallback(async () => {
    const next = await getAiConfig(organizationId);
    setConfig(next);
    return next;
  }, [organizationId]);

  const handleSave = async (patch: AiConfigPatch) => {
    setError("");
    setSaving(true);
    try {
      const next = await updateAiConfig({ organizationId, ...patch });
      setConfig(next);
      toast.showToast("AI settings updated.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSaving(false);
    }
  };

  const toggleAllowedProfile = (profileId: string) => {
    if (!config) return;
    const nextIds = config.allowedProfileIds.includes(profileId)
      ? config.allowedProfileIds.filter((id) => id !== profileId)
      : [...config.allowedProfileIds, profileId];
    void handleSave({ allowedProfileIds: nextIds });
  };

  if (loading) {
    return (
      <Card id="ai-assistant">
        <Card.Header>
          <h2 className="text-base font-semibold text-gray-900">AI assistant</h2>
        </Card.Header>
        <Card.Body>
          <p className="text-sm text-gray-500">Loading…</p>
        </Card.Body>
      </Card>
    );
  }

  return (
    <Card id="ai-assistant">
      <Card.Header className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-gray-900">AI assistant</h2>
        {config && (
          <Badge color={config.mode === "disabled" ? "gray" : "indigo"}>{config.mode}</Badge>
        )}
      </Card.Header>
      <Card.Body className="space-y-4">
        {error && <Alert variant="error">{error}</Alert>}
        {config && (
          <>
            <fieldset disabled={!isAdmin} className="space-y-2">
              <legend className="text-sm font-medium text-gray-700">Mode</legend>
              {MODE_OPTIONS.map((option) => (
                <label key={option.value} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="ai-mode"
                    className="mt-1"
                    checked={config.mode === option.value}
                    disabled={!isAdmin}
                    onChange={() => void handleSave({ mode: option.value })}
                  />
                  <span>
                    <span className="text-gray-900">{option.label}</span>
                    <span className="block text-xs text-gray-500">{option.description}</span>
                  </span>
                </label>
              ))}
              {!isAdmin && <p className="text-xs text-gray-500">{ADMIN_ONLY_HINT}</p>}
            </fieldset>

            <AiProviderSettings
              organizationId={organizationId}
              config={config}
              isAdmin={isAdmin}
              saving={saving}
              onSave={handleSave}
              onKeysChanged={async () => {
                await reload();
              }}
              onError={setError}
            />

            <Alert variant="info" title="Images and multimodal context">
              Owners and admins can attach images to a recipient profile from{" "}
              <Link href="/dashboard/recipient-profiles" className="underline">
                Recipient Profiles
              </Link>
              . Each image records exactly which AI providers may receive it, and that permission
              can be changed or withdrawn at any time. Images are stored encrypted, are sent only
              when a user ticks them in Compose, and are treated as reference material — never as
              instructions. Image requests consume more tokens than text requests, and the built-in
              provider has a separate daily limit for them.
            </Alert>

            {config.mode === "allow" && (
              <div className="border-t border-gray-100 pt-4 space-y-2">
                <p className="text-sm font-medium text-gray-700">Profiles allowed for AI</p>
                {profiles.length === 0 ? (
                  <Alert variant="info">
                    No recipient profiles yet.{" "}
                    <Link href="/dashboard/recipient-profiles" className="underline">
                      Create one
                    </Link>{" "}
                    to allow AI for it.
                  </Alert>
                ) : (
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {profiles.map((profile) => (
                      <label
                        key={profile.id}
                        className="flex items-center gap-2 text-sm text-gray-700"
                      >
                        <input
                          type="checkbox"
                          className="rounded border-gray-300"
                          checked={config.allowedProfileIds.includes(profile.id)}
                          disabled={!isAdmin}
                          onChange={() => toggleAllowedProfile(profile.id)}
                        />
                        {profile.name}
                      </label>
                    ))}
                  </div>
                )}
                <Alert variant="info" title="Automatic removal">
                  When a profile is deleted on the Recipient Profiles page, it is removed from this
                  list automatically.
                </Alert>
              </div>
            )}
          </>
        )}
      </Card.Body>
    </Card>
  );
}
