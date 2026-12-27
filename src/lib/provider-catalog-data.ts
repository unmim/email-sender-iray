import type { NewProviderCatalogEntry } from "./db/schema";

/**
 * Canonical list of third-party email delivery providers offered in the
 * provider catalog. Costs are expressed in micro-USD per email
 * (1 email = 1/1,000,000 USD) and are approximate list prices — they are
 * used for reporting/routing hints only, never for billing.
 *
 * Icons are intentionally omitted (no third-party logo redistribution).
 */
export const PROVIDER_CATALOG_SEED: NewProviderCatalogEntry[] = [
  {
    slug: "resend",
    displayName: "Resend",
    iconUrl: null,
    baseCostPerEmailMicros: "400",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: false,
      inbound: true,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "amazon-ses",
    displayName: "Amazon SES",
    iconUrl: null,
    baseCostPerEmailMicros: "100",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: true,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "postmark",
    displayName: "Postmark",
    iconUrl: null,
    baseCostPerEmailMicros: "1250",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: true,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "mailgun",
    displayName: "Mailgun",
    iconUrl: null,
    baseCostPerEmailMicros: "800",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: true,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "sendgrid",
    displayName: "SendGrid",
    iconUrl: null,
    baseCostPerEmailMicros: "900",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: true,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "brevo",
    displayName: "Brevo",
    iconUrl: null,
    baseCostPerEmailMicros: "250",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: false,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "mailjet",
    displayName: "Mailjet",
    iconUrl: null,
    baseCostPerEmailMicros: "250",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: false,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "sparkpost",
    displayName: "SparkPost",
    iconUrl: null,
    baseCostPerEmailMicros: "900",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: true,
      batchSending: true,
    }),
    isActive: true,
  },
  {
    slug: "mandrill",
    displayName: "Mandrill",
    iconUrl: null,
    baseCostPerEmailMicros: "2000",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: true,
      batchSending: false,
    }),
    isActive: true,
  },
  {
    slug: "smtp2go",
    displayName: "SMTP2GO",
    iconUrl: null,
    baseCostPerEmailMicros: "1000",
    capabilities: JSON.stringify({
      api: true,
      smtp: true,
      webhooks: true,
      templates: true,
      inbound: false,
      batchSending: true,
    }),
    isActive: true,
  },
] as const as NewProviderCatalogEntry[];
