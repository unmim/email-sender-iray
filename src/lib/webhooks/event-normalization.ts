const NUMERIC_PATTERN = /^-?\d+(\.\d+)?$/;

function unixToIso(value: number): string | null {
  const milliseconds = Math.abs(value) >= 1e12 ? value : value * 1000;
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/**
 * Normalizes a provider timestamp into an ISO-8601 string.
 *
 * Providers use ISO-8601 (Postmark, Mandrill's `ts` is Unix seconds, SES),
 * Unix seconds (Mailgun, Mailjet, SparkPost, Mandrill) or Unix milliseconds
 * (some SendGrid and SparkPost fields). Numeric strings are accepted because
 * several providers serialize their timestamps as strings.
 */
export function normalizeOccurredAt(
  value: unknown,
  fallback: string = new Date().toISOString(),
): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return unixToIso(value) ?? fallback;
  }

  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    if (NUMERIC_PATTERN.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) return unixToIso(numeric) ?? fallback;
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }

  return fallback;
}
