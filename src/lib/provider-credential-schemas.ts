/**
 * Provider credential field definitions.
 *
 * Used to dynamically render credential input forms in the dashboard
 * when adding/editing an email provider. Each provider type has different
 * fields (API key, domain, region, etc.).
 */

export interface CredentialField {
  key: string;
  label: string;
  type: "text" | "password";
  placeholder?: string;
  required: boolean;
  helpText?: string;
}

export const PROVIDER_CREDENTIAL_FIELDS: Record<string, CredentialField[]> = {
  resend: [
    {
      key: "api_key",
      label: "Resend API Key",
      type: "password",
      placeholder: "re_...",
      required: true,
      helpText: "Found in your Resend dashboard under API Keys",
    },
  ],

  "amazon-ses": [
    {
      key: "access_key",
      label: "AWS Access Key ID",
      type: "text",
      placeholder: "AKIA...",
      required: true,
    },
    {
      key: "secret_key",
      label: "AWS Secret Access Key",
      type: "password",
      placeholder: "••••••••••••••••",
      required: true,
    },
    {
      key: "region",
      label: "AWS Region",
      type: "text",
      placeholder: "us-east-1",
      required: true,
      helpText: "Region where your SES identity is verified (e.g., us-east-1, eu-west-1)",
    },
  ],

  postmark: [
    {
      key: "server_token",
      label: "Postmark Server Token",
      type: "password",
      placeholder: "••••••••••••••••",
      required: true,
      helpText: "Found in Postmark under Server Settings > API Token",
    },
  ],

  mailgun: [
    {
      key: "api_key",
      label: "Mailgun API Key",
      type: "password",
      placeholder: "key-•••••••••••••",
      required: true,
    },
    {
      key: "domain",
      label: "Mailgun Domain",
      type: "text",
      placeholder: "mg.example.com",
      required: true,
      helpText: "Your verified sending domain in Mailgun",
    },
    {
      key: "endpoint",
      label: "Mailgun API Endpoint",
      type: "text",
      placeholder: "https://api.mailgun.net",
      required: false,
      helpText: "Default: https://api.mailgun.net (change only if using EU region)",
    },
  ],

  sendgrid: [
    {
      key: "api_key",
      label: "SendGrid API Key",
      type: "password",
      placeholder: "SG.••••••••••••••",
      required: true,
      helpText: "Create an API key with 'Full Access' or 'Mail Send' permissions",
    },
  ],

  brevo: [
    {
      key: "api_key",
      label: "Brevo API Key",
      type: "password",
      placeholder: "xkeysib-••••••••••••••••",
      required: true,
      helpText: "Found in your Brevo dashboard under SMTP & API > API Keys",
    },
  ],

  mailjet: [
    {
      key: "api_key",
      label: "Mailjet API Key",
      type: "text",
      placeholder: "••••••••••••••••",
      required: true,
    },
    {
      key: "api_secret",
      label: "Mailjet API Secret Key",
      type: "password",
      placeholder: "••••••••••••••••",
      required: true,
    },
  ],

  sparkpost: [
    {
      key: "api_key",
      label: "SparkPost API Key",
      type: "password",
      placeholder: "••••••••••••••••",
      required: true,
      helpText: "Create an API key with 'Transmission' permissions",
    },
  ],

  mandrill: [
    {
      key: "api_key",
      label: "Mandrill API Key",
      type: "password",
      placeholder: "••••••••••••••••",
      required: true,
      helpText: "Found in Mandrill under Settings > API Keys",
    },
  ],

  smtp2go: [
    {
      key: "api_key",
      label: "SMTP2GO API Key",
      type: "password",
      placeholder: "••••••••••••••••",
      required: true,
      helpText: "Found in your SMTP2GO dashboard under Settings > API Keys",
    },
  ],
};

/**
 * Validates that all required credential fields are present and non-empty.
 *
 * @param providerSlug - The provider catalog slug (e.g., "resend")
 * @param credentials - The raw credentials object
 * @throws Error if a required field is missing or empty
 */
export function validateCredentials(
  providerSlug: string,
  credentials: Record<string, string>,
): void {
  const fields = PROVIDER_CREDENTIAL_FIELDS[providerSlug];
  if (!fields) {
    throw new Error(`Unknown provider: ${providerSlug}`);
  }

  for (const field of fields) {
    const value = credentials[field.key];
    if (field.required && (!value || !value.trim())) {
      throw new Error(`Missing required credential: ${field.label}`);
    }
  }
}
