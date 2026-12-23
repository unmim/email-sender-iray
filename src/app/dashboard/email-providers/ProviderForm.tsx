"use client";

import type { FormEvent } from "react";
import { Input, Select, Badge, Button } from "@/components/ui";
import {
  PROVIDER_CREDENTIAL_FIELDS,
  type CredentialField,
} from "@/lib/provider-credential-schemas";
import { hasWebhookReceiver } from "@/lib/providers";
import { formatEstimatedCost } from "@/lib/provider-cost";

export interface ProviderCatalogEntry extends Record<string, unknown> {
  id: string;
  slug: string;
  displayName: string;
  baseCostPerEmailMicros?: string | null;
}

const WEBHOOK_SECRET_HINTS: Record<string, { label: string; placeholder: string; help: string }> = {
  resend: {
    label: "Webhook Signing Secret",
    placeholder: "whsec_...",
    help: "Standard Webhooks (Svix) signing secret from Resend → Webhooks settings. Verified via svix-signature headers.",
  },
  brevo: {
    label: "Webhook Auth Token",
    placeholder: "long-random-token",
    help: "Bearer token for Brevo's webhook auth (Authorization: Bearer <token>). Paste the same token in Brevo → Webhooks → Authentication.",
  },
  smtp2go: {
    label: "Webhook Auth Token",
    placeholder: "long-random-token",
    help: "Shared secret for SMTP2GO → Settings → Webhooks. Use a Bearer token, or the base64 user:pass value SMTP2GO calls auth_header_value.",
  },
  postmark: {
    label: "Webhook Password",
    placeholder: "long-random-token",
    help: "Password for the HTTP Basic credential on the Postmark webhook URL (https://user:pass@host/path). ESIray accepts the password or the whole base64 credential.",
  },
  mailgun: {
    label: "Webhook Signing Key",
    placeholder: "hex signing key",
    help: "HTTP webhook signing key from Mailgun → Settings → API Security. ESIray verifies the HMAC-SHA256 signature over timestamp+token.",
  },
  sendgrid: {
    label: "Event Webhook Public Key",
    placeholder: "-----BEGIN PUBLIC KEY-----",
    help: "Public key from SendGrid → Settings → Mail Settings → Event Webhooks → Signature verification. ESIray verifies the ECDSA signature over the raw body.",
  },
  mailjet: {
    label: "Webhook Password",
    placeholder: "long-random-token",
    help: "Password for the HTTP Basic credential in the Mailjet callback URL (https://user:password@host/path).",
  },
  sparkpost: {
    label: "Webhook Secret",
    placeholder: "whsec_... or a shared secret",
    help: "Standard Webhooks secret (whsec_...) for current SparkPost/Bird webhooks, or the Basic password for legacy SparkPost webhooks.",
  },
  mandrill: {
    label: "Webhook Auth Key",
    placeholder: "auth key",
    help: "auth_key from Mailchimp Transactional → Webhooks. ESIray verifies the HMAC-SHA1 signature over the registered URL and the decoded form fields.",
  },
  "amazon-ses": {
    label: "SES Event Topic ARN",
    placeholder: "arn:aws:sns:us-east-1:123456789012:ses-events",
    help: "The Amazon SNS topic that publishes your SES events. ESIray verifies the SNS signature and only accepts events from this topic.",
  },
};

const DEFAULT_WEBHOOK_SECRET_HINT = {
  label: "Webhook Signing Secret",
  placeholder: "whsec_...",
  help: "Verifies inbound webhook signatures. Copy it from your provider&apos;s webhook settings.",
};

interface ProviderFormProps {
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  title: string;
  providerId: string;
  displayName: string;
  credentials: Record<string, string>;
  priority: number;
  dailyLimit: string;
  monthlyLimit: string;
  costOverride: string;
  webhookSecret: string;
  connectionId?: string;
  onFieldChange: (field: string, value: string | number | Record<string, string>) => void;
  catalog: ProviderCatalogEntry[];
  onCancel: () => void;
  formLoading: boolean;
  isEdit?: boolean;
}

export function ProviderForm({
  onSubmit,
  title,
  providerId,
  displayName,
  credentials,
  priority,
  dailyLimit,
  monthlyLimit,
  costOverride,
  webhookSecret,
  connectionId,
  onFieldChange,
  catalog,
  onCancel,
  formLoading,
  isEdit = false,
}: ProviderFormProps) {
  const selectedCatalog = catalog.find((p) => p.id === providerId);
  const selectedSlug = selectedCatalog?.slug;
  const listPrice = selectedCatalog?.baseCostPerEmailMicros
    ? formatEstimatedCost(selectedCatalog.baseCostPerEmailMicros)
    : null;
  const fields: CredentialField[] = selectedSlug
    ? PROVIDER_CREDENTIAL_FIELDS[selectedSlug] || []
    : [];
  const receiverLive = selectedSlug ? hasWebhookReceiver(selectedSlug) : false;
  const secretHint =
    (selectedSlug && WEBHOOK_SECRET_HINTS[selectedSlug]) || DEFAULT_WEBHOOK_SECRET_HINT;
  const appOrigin =
    process.env.NEXT_PUBLIC_APP_URL ||
    (typeof window !== "undefined" ? window.location.origin : "");
  const webhookUrl =
    isEdit && connectionId && selectedSlug
      ? `${appOrigin}/api/webhooks/${selectedSlug}/${connectionId}`
      : null;

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Select
        label="Provider"
        value={providerId}
        onChange={(e) => onFieldChange("providerId", e.target.value)}
        required
        disabled={isEdit}
      >
        <option value="">Select a provider</option>
        {catalog.map((p) => (
          <option key={p.id} value={p.id}>
            {p.displayName}
          </option>
        ))}
      </Select>
      {selectedSlug && (
        <div className="flex items-center gap-2">
          <Badge color={receiverLive ? "green" : "gray"} dot>
            {receiverLive ? "Webhook receiver live" : "Webhook receiver coming soon"}
          </Badge>
          <span className="text-xs text-gray-500">
            {receiverLive
              ? "Bounce/complaint/delivery events are processed for this provider."
              : "The provider supports webhooks, but ESIray's receiver is not wired up yet."}
          </span>
        </div>
      )}
      <Input
        label="Display Name"
        placeholder="My Account"
        value={displayName}
        onChange={(e) => onFieldChange("displayName", e.target.value)}
        required
      />
      {fields.length > 0 && (
        <fieldset className="space-y-3 border border-gray-200 rounded-lg p-4">
          <legend className="text-sm font-medium text-gray-700 px-2">Credentials</legend>
          {isEdit && (
            <p className="text-xs text-gray-500">
              Leave fields blank to keep the current credentials. Filled fields replace the stored
              credentials.
            </p>
          )}
          {fields.map((field: CredentialField) => (
            <Input
              key={field.key}
              label={field.label}
              type={field.type}
              placeholder={field.placeholder}
              hint={field.helpText}
              value={credentials[field.key] || ""}
              onChange={(e) =>
                onFieldChange("credentials", {
                  ...credentials,
                  [field.key]: e.target.value,
                })
              }
              required={field.required && !isEdit}
            />
          ))}
        </fieldset>
      )}
      {fields.length === 0 && providerId && (
        <p className="text-sm text-gray-500">Select a provider to see credential fields</p>
      )}
      <Input
        label={`${secretHint.label}${isEdit ? "" : " (optional)"}`}
        type="password"
        placeholder={isEdit ? "Leave blank to keep current secret" : secretHint.placeholder}
        hint={secretHint.help}
        value={webhookSecret}
        onChange={(e) => onFieldChange("webhookSecret", e.target.value)}
        autoComplete="new-password"
      />
      {webhookUrl && (
        <div className="mt-3">
          <label className="block text-sm font-medium text-gray-700 mb-1">Webhook URL</label>
          <input
            readOnly
            value={webhookUrl}
            onFocus={(e) => e.target.select()}
            className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-600 cursor-text"
          />
          <p className="text-xs text-gray-500 mt-1">
            Register this URL as the endpoint in your provider&apos;s webhook settings.
          </p>
        </div>
      )}
      <Input
        label="Priority (lower = tried first)"
        type="number"
        min={0}
        value={priority}
        onChange={(e) => onFieldChange("priority", parseInt(e.target.value) || 100)}
      />
      <fieldset className="space-y-3 border border-gray-200 rounded-lg p-4">
        <legend className="text-sm font-medium text-gray-700 px-2">Send limits</legend>
        <p className="text-xs text-gray-500">
          Caps how many emails ESIray sends through this connection. When a limit is reached the
          connection is skipped and traffic fails over to the next provider. Leave blank for no
          limit.
        </p>
        <Input
          label="Daily limit (emails, UTC day)"
          type="number"
          min={0}
          step={1}
          placeholder="No limit"
          value={dailyLimit}
          onChange={(e) => onFieldChange("dailyLimit", e.target.value)}
        />
        <Input
          label="Monthly limit (emails, UTC month)"
          type="number"
          min={0}
          step={1}
          placeholder="No limit"
          value={monthlyLimit}
          onChange={(e) => onFieldChange("monthlyLimit", e.target.value)}
        />
      </fieldset>
      <fieldset className="space-y-3 border border-gray-200 rounded-lg p-4">
        <legend className="text-sm font-medium text-gray-700 px-2">Estimated cost</legend>
        <p className="text-xs text-gray-500">
          ESIray reports an estimated provider cost for every email it sends. Leave blank to use the
          list price
          {listPrice ? ` (${listPrice} per email)` : ""}. The estimate is for reporting only — it is
          never a provider invoice and never what ESIray bills: ESIray charges the monthly plan
          price, and sending pauses at the plan&apos;s included volume.
        </p>
        <Input
          label="Cost per email (USD)"
          type="text"
          inputMode="decimal"
          placeholder={listPrice ?? "List price"}
          value={costOverride}
          onChange={(e) => onFieldChange("costOverride", e.target.value)}
        />
      </fieldset>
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
