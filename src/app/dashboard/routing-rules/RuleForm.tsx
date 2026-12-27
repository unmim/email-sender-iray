"use client";

import type { FormEvent } from "react";
import { Input, Select, Button, Badge } from "@/components/ui";
import { MATCH_TYPES, type ProviderConnection } from "./display";

interface RuleFormProps {
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  title: string;
  name: string;
  matchType: string;
  matchValue: string;
  priority: number;
  isActive: boolean;
  providers: ProviderConnection[];
  providerOrder: string[];
  onToggleProvider: (providerId: string) => void;
  onFieldChange: (field: string, value: string | number | boolean) => void;
  onCancel: () => void;
  formLoading: boolean;
}

export function RuleForm({
  onSubmit,
  title,
  name,
  matchType,
  matchValue,
  priority,
  isActive,
  providers,
  providerOrder,
  onToggleProvider,
  onFieldChange,
  onCancel,
  formLoading,
}: RuleFormProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Input
        label="Name"
        placeholder="Fallback Rule"
        value={name}
        onChange={(e) => onFieldChange("name", e.target.value)}
        required
      />
      <Select
        label="Match Type"
        value={matchType}
        onChange={(e) => onFieldChange("matchType", e.target.value)}
      >
        {MATCH_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </Select>
      {matchType !== "all" && (
        <Input
          label="Match Value"
          placeholder={matchType === "domain" ? "example.com" : "transactional"}
          value={matchValue}
          onChange={(e) => onFieldChange("matchValue", e.target.value)}
          required
        />
      )}
      <Input
        label="Priority (lower = evaluated first)"
        type="number"
        min={0}
        value={priority}
        onChange={(e) => onFieldChange("priority", parseInt(e.target.value) || 100)}
      />
      <fieldset>
        <legend className="block text-sm font-medium text-gray-700 mb-1">Providers</legend>
        <p className="text-xs text-gray-500 mb-2">
          Checked providers are tried in numbered order (first = tried first). Leave all unchecked
          to use every enabled provider by priority.
        </p>
        {providers.length === 0 ? (
          <p className="text-sm text-gray-500">
            No providers connected yet — the rule will fall back to default routing.
          </p>
        ) : (
          <div className="space-y-2">
            {providers.map((provider) => {
              const index = providerOrder.indexOf(provider.id);
              return (
                <label
                  key={provider.id}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                    index >= 0
                      ? "border-[var(--color-accent)] bg-[var(--color-accent)]/5"
                      : "border-gray-200"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={index >= 0}
                      onChange={() => onToggleProvider(provider.id)}
                      className="h-4 w-4 accent-[var(--color-accent)]"
                    />
                    <span className="font-medium text-gray-900">{provider.displayName}</span>
                    {!provider.isEnabled && <Badge color="gray">Disabled</Badge>}
                  </span>
                  {index >= 0 && (
                    <span className="text-xs font-semibold text-[var(--color-accent)]">
                      #{index + 1}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        )}
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(e) => onFieldChange("isActive", e.target.checked)}
          className="h-4 w-4 accent-[var(--color-accent)]"
        />
        Rule is active
      </label>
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
