/**
 * Provider adapter registry.
 *
 * Maps provider catalog slugs to their adapter implementations.
 * Only providers with implemented adapters will resolve.
 */

import type { ProviderAdapter } from "./types";
import { ResendAdapter } from "./resend";
import { BrevoAdapter } from "./brevo";
import { Smtp2GoAdapter } from "./smtp2go";
import { AmazonSesAdapter } from "./amazon-ses";
import { PostmarkAdapter } from "./postmark";
import { MailgunAdapter } from "./mailgun";
import { SendGridAdapter } from "./sendgrid";
import { MailjetAdapter } from "./mailjet";
import { SparkPostAdapter } from "./sparkpost";
import { MandrillAdapter } from "./mandrill";

// Registry of implemented adapters only.
// Add new adapters here as they are implemented.
const adapterRegistry: Record<string, ProviderAdapter> = {
  resend: new ResendAdapter(),
  brevo: new BrevoAdapter(),
  smtp2go: new Smtp2GoAdapter(),
  "amazon-ses": new AmazonSesAdapter(),
  postmark: new PostmarkAdapter(),
  mailgun: new MailgunAdapter(),
  sendgrid: new SendGridAdapter(),
  mailjet: new MailjetAdapter(),
  sparkpost: new SparkPostAdapter(),
  mandrill: new MandrillAdapter(),
};

/**
 * Returns the adapter for a given provider slug.
 *
 * @param slug - The provider catalog slug (e.g., "resend", "sendgrid")
 * @returns The adapter instance, or null if not yet implemented
 */
export function getAdapter(slug: string): ProviderAdapter | null {
  return adapterRegistry[slug] ?? null;
}

/**
 * Returns true if the provider has an implemented adapter.
 */
export function hasAdapter(slug: string): boolean {
  return slug in adapterRegistry;
}

/**
 * Returns a list of all supported provider slugs (those with implemented adapters).
 */
export function getSupportedProviders(): string[] {
  return Object.keys(adapterRegistry);
}

/**
 * Returns true if the provider has a live webhook receiver
 * (verifyWebhook + a normalizer — either the single-event
 * `normalizeWebhookEvent` or the batch-aware `normalizeWebhookEvents`).
 */
export function hasWebhookReceiver(slug: string): boolean {
  const adapter = adapterRegistry[slug];
  if (!adapter?.verifyWebhook) return false;
  return Boolean(adapter.normalizeWebhookEvent || adapter.normalizeWebhookEvents);
}
