"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Badge, Button, ConfirmDialog, Input, Select } from "@/components/ui";
import { deleteAiApiKey, saveAiApiKey, type SerializedAiConfig } from "@/actions";
import { AI_PROVIDER_CATALOG, getAiProvider, getAiModel } from "@/lib/ai/catalog";
import { AI_MAX_FALLBACK_TARGETS } from "@/lib/ai/config";
import type { AiModelDescriptor } from "@/lib/ai/catalog";

export interface AiConfigPatch {
  mode?: "disabled" | "ask" | "allow";
  provider?: string;
  model?: string;
  fallbackModels?: SerializedAiConfig["fallbackModels"];
  allowedProfileIds?: string[];
}

interface AiProviderSettingsProps {
  organizationId: string;
  config: SerializedAiConfig;
  isAdmin: boolean;
  saving: boolean;
  onSave: (patch: AiConfigPatch) => Promise<void>;
  onKeysChanged: () => Promise<void>;
  onError: (message: string) => void;
}

function formatTokens(tokens: number | null): string {
  return tokens === null ? "not published" : `${tokens.toLocaleString("en-US")} tokens`;
}

function describeModel(model: AiModelDescriptor): string {
  const limits = `Context window: ${formatTokens(model.contextWindowTokens)}. Maximum output: ${formatTokens(model.maxOutputTokens)}.`;
  if (!model.pricing) {
    return `${model.description} ${limits} The operator covers this model's cost; no per-token price applies to you.`;
  }
  const price = `$${model.pricing.inputUsdPerMillionTokens} in / $${model.pricing.outputUsdPerMillionTokens} out per 1M tokens`;
  return `${model.description} ${limits} List price: ${price} (verified ${model.pricing.asOf}).`;
}

interface ProviderKeyRowProps {
  organizationId: string;
  providerId: string;
  label: string;
  placeholder: string;
  hasKey: boolean;
  isAdmin: boolean;
  onKeysChanged: () => Promise<void>;
  onError: (message: string) => void;
}

function ProviderKeyRow({
  organizationId,
  providerId,
  label,
  placeholder,
  hasKey,
  isAdmin,
  onKeysChanged,
  onError,
}: ProviderKeyRowProps) {
  const [editing, setEditing] = useState<boolean>(false);
  const [apiKey, setApiKey] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  const save = async () => {
    if (!apiKey.trim()) {
      onError("Paste the API key first.");
      return;
    }
    onError("");
    setBusy(true);
    try {
      await saveAiApiKey({ organizationId, provider: providerId, apiKey: apiKey.trim() });
      setApiKey("");
      setEditing(false);
      await onKeysChanged();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : "Failed to save the API key");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setConfirmDelete(false);
    setBusy(true);
    try {
      await deleteAiApiKey(organizationId, providerId);
      await onKeysChanged();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : "Failed to delete the API key");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-gray-900">{label}</span>
          <Badge color={hasKey ? "green" : "gray"}>{hasKey ? "Key stored" : "No key"}</Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          {!editing && (
            <Button
              size="sm"
              variant="outline"
              disabled={!isAdmin}
              onClick={() => setEditing(true)}
            >
              {hasKey ? "Replace key" : "Add key"}
            </Button>
          )}
          {hasKey && !editing && (
            <Button
              size="sm"
              variant="outline"
              disabled={!isAdmin}
              onClick={() => setConfirmDelete(true)}
            >
              Delete key
            </Button>
          )}
        </div>
      </div>
      {editing && (
        <div className="mt-3 max-w-md space-y-2">
          <Input
            label={`${label} API key`}
            type="password"
            autoComplete="off"
            placeholder={placeholder}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            disabled={!isAdmin}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={save} loading={busy} disabled={!isAdmin}>
              Save key
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setApiKey("");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete the stored ${label} key?`}
        message="The encrypted key is removed permanently, and any provider or fallback that depends on it stops until a new key is stored."
        confirmLabel="Delete key"
        loading={busy}
        onConfirm={remove}
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  );
}

export function AiProviderSettings({
  organizationId,
  config,
  isAdmin,
  saving,
  onSave,
  onKeysChanged,
  onError,
}: AiProviderSettingsProps) {
  const primary = getAiProvider(config.provider);
  const selectedModel = getAiModel(config.provider, config.model);
  const byokProviders = AI_PROVIDER_CATALOG.filter((provider) => provider.requiresOwnCredentials);
  const fallbackKey = (target: SerializedAiConfig["fallbackModels"][number]): string =>
    `${target.provider}::${target.model}`;
  const selectedFallbacks = new Set(config.fallbackModels.map(fallbackKey));

  const toggleFallback = (providerId: string, modelId: string) => {
    if (providerId === config.provider && modelId === config.model) return;
    const key = `${providerId}::${modelId}`;
    const next = selectedFallbacks.has(key)
      ? config.fallbackModels.filter((target) => fallbackKey(target) !== key)
      : [...config.fallbackModels, { provider: providerId, model: modelId }];
    void onSave({ fallbackModels: next });
  };

  return (
    <div className="space-y-4 border-t border-gray-100 pt-4">
      <fieldset disabled={!isAdmin || saving} className="space-y-2">
        <legend className="text-sm font-medium text-gray-700">AI provider and model</legend>
        {AI_PROVIDER_CATALOG.map((provider) => (
          <label key={provider.id} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="ai-provider"
              className="mt-1"
              checked={config.provider === provider.id}
              onChange={() => void onSave({ provider: provider.id })}
            />
            <span>
              <span className="text-gray-900">{provider.label}</span>
              <span className="block text-xs text-gray-500">{provider.description}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="max-w-md space-y-2">
        <Select
          label="Model"
          value={config.model}
          disabled={!isAdmin || saving}
          onChange={(event) => void onSave({ model: event.target.value })}
        >
          {(primary?.models ?? []).map((model) => (
            <option key={model.id} value={model.id}>
              {model.label}
            </option>
          ))}
        </Select>
        {selectedModel && <p className="text-xs text-gray-500">{describeModel(selectedModel)}</p>}
      </div>

      {primary?.requiresOwnCredentials ? (
        <Alert variant="info" title={`Billed to your ${primary.label} account`}>
          Requests use your own key, so the provider applies your quota and bills any usage to you.
          ESIray does not charge for these requests. Only the profile fields you select in Compose
          plus your instruction are sent — see the{" "}
          <Link href="/privacy" className="underline">
            Privacy Policy
          </Link>
          .
        </Alert>
      ) : (
        <Alert variant="info" title="Included in your plan">
          Built-in generation needs no provider account or payment method. It is covered by your
          plan&apos;s daily AI allowance, within a shared operator-funded cap. Only the profile
          fields you select in Compose plus your instruction are sent — see the{" "}
          <Link href="/privacy" className="underline">
            Privacy Policy
          </Link>
          .
        </Alert>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium text-gray-700">Personal API keys</p>
        {byokProviders.map((provider) => (
          <ProviderKeyRow
            key={provider.id}
            organizationId={organizationId}
            providerId={provider.id}
            label={provider.label}
            placeholder={provider.credentialPlaceholder ?? ""}
            hasKey={config.keyedProviders.includes(provider.id)}
            isAdmin={isAdmin}
            onKeysChanged={onKeysChanged}
            onError={onError}
          />
        ))}
        <p className="text-xs text-gray-500">
          Keys are encrypted at rest, never returned to the browser, and never written to audit
          logs.
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-gray-700">Fallback models (optional)</p>
        <p className="text-xs text-gray-500">
          Failover is off by default. When enabled, ESIray retries a request with the next model
          only for temporary provider failures (rate limits, overload, outages, unusable output). At
          most {AI_MAX_FALLBACK_TARGETS} fallbacks and one attempt per model. A model and its
          fallbacks receive the same prompt, so the same context may reach more than one provider —
          and each provider bills its own usage.
        </p>
        <fieldset disabled={!isAdmin || saving} className="space-y-3">
          {AI_PROVIDER_CATALOG.map((provider) => (
            <div key={provider.id}>
              <p className="text-xs font-medium text-gray-600">
                {provider.label}
                {provider.requiresOwnCredentials &&
                  !config.keyedProviders.includes(provider.id) && (
                    <span className="ml-2 font-normal text-gray-400">(needs a stored key)</span>
                  )}
              </p>
              <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {provider.models.map((model) => {
                  const isPrimary = provider.id === config.provider && model.id === config.model;
                  const isSelected = selectedFallbacks.has(`${provider.id}::${model.id}`);
                  const atLimit = config.fallbackModels.length >= AI_MAX_FALLBACK_TARGETS;
                  const missingKey =
                    provider.requiresOwnCredentials && !config.keyedProviders.includes(provider.id);
                  return (
                    <label
                      key={model.id}
                      className={`flex items-center gap-2 text-sm ${
                        isPrimary ? "text-gray-400" : "text-gray-700"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="rounded border-gray-300"
                        checked={isSelected}
                        disabled={isPrimary || (!isSelected && (atLimit || missingKey))}
                        onChange={() => toggleFallback(provider.id, model.id)}
                      />
                      {model.label}
                      {isPrimary && <span className="text-xs">(primary)</span>}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </fieldset>
        {config.fallbackModels.length > 0 && (
          <Alert variant="warning" title="Fallback is active">
            {[
              `${config.provider} · ${config.model}`,
              ...config.fallbackModels.map((target) => `${target.provider} · ${target.model}`),
            ].join(" → ")}
            . Usage is billed by each provider you have enabled.
          </Alert>
        )}
        {config.invalidFallbackModels.length > 0 && (
          <Alert variant="warning" title="A configured fallback is no longer available">
            {config.invalidFallbackModels.join(", ")} is not in the supported model catalog, so it
            is ignored. Pick another model below or save the settings to remove it.
          </Alert>
        )}
      </div>

      <Alert variant="info" title="What is sent, and what is kept">
        Each request sends only this: the AI instructions, the recipient-profile fields you tick in
        Compose (or in the schedule), and your instruction text. Drafts are not stored and
        conversation history is not persisted — a retry starts a fresh, single-turn request.
      </Alert>
    </div>
  );
}
