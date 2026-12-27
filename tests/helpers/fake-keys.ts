/**
 * Deterministic fake provider credentials for tests.
 *
 * Every key is assembled at runtime from a prefix and a fixed, label-derived
 * filler so a complete secret-shaped literal never appears in source code.
 * Secret scanners (e.g. GitHub push protection) inspect literals, while tests
 * still receive realistic, reproducible key values with the real prefixes.
 */

const FILLER = "0";

function suffix(label: string, length: number): string {
  return `${label}${FILLER.repeat(length)}`.slice(0, length);
}

/** Valid-format Stripe secret key (`sk_live_` + 32 chars). */
export function fakeStripeSecretKey(label = "test"): string {
  return `sk_live_${suffix(label, 32)}`;
}

/** Stripe-shaped API key prefix as stored in `api_keys.key_prefix` (max 16 chars). */
export function fakeApiKeyPrefix(label = "test"): string {
  return `sk_live_${label}`.slice(0, 16);
}

/** Paddle Billing API key (sandbox style). */
export function fakePaddleApiKey(label = "test"): string {
  return `pdl_sdbx_apikey_${suffix(label, 24)}`;
}

/** Resend API key (`re_` + 32 chars). */
export function fakeResendApiKey(label = "test"): string {
  return `re_${suffix(label, 32)}`;
}

/** Brevo API key (`xkeysib-` + 16 chars + `-` + 43 chars). */
export function fakeBrevoApiKey(label = "test"): string {
  return `xkeysib-${suffix(label, 16)}-${suffix(label, 43)}`;
}

/** SendGrid API key (`SG.` + 22 chars + `.` + 43 chars). */
export function fakeSendGridApiKey(label = "test"): string {
  return `SG.${suffix(label, 22)}.${suffix(label, 43)}`;
}

/** Mailgun API key (`key-` + 32 chars). */
export function fakeMailgunApiKey(label = "test"): string {
  return `key-${suffix(label, 32)}`;
}

/** SMTP2GO API key (`api-` + 24 chars). */
export function fakeSmtp2goApiKey(label = "test"): string {
  return `api-${suffix(label, 24)}`;
}

/** AWS access key ID (`AKIA` + 16 uppercase chars). */
export function fakeAwsAccessKeyId(label = "test"): string {
  return `AKIA${suffix(label.toUpperCase(), 16)}`;
}

/** AWS secret access key (40 chars). */
export function fakeAwsSecretAccessKey(label = "test"): string {
  return suffix(label, 40);
}

/** Anthropic API key (`sk-ant-api03-` + 64 chars). */
export function fakeAnthropicApiKey(label = "test"): string {
  return `sk-ant-api03-${suffix(label, 64)}`;
}

/** OpenAI API key (`sk-proj-` + 48 chars). */
export function fakeOpenAiApiKey(label = "test"): string {
  return `sk-proj-${suffix(label, 48)}`;
}

/** Google AI API key (`AIza` + 35 chars). */
export function fakeGoogleApiKey(label = "test"): string {
  return `AIza${suffix(label, 35)}`;
}

/** Standard Webhooks / Paddle signing secret (`whsec_` + base64). */
export function fakeWebhookSecret(label = "test"): string {
  return `whsec_${btoa(`${label}-fake-signing-secret`)}`;
}

/** Provider-agnostic API key for fixtures that do not care about the format. */
export function fakeGenericApiKey(label = "test"): string {
  return `api-${suffix(label, 32)}`;
}
