/**
 * One-time scheduled sends are stored as absolute instants.
 *
 * The dashboard collects a browser-local wall-clock value and resolves it to
 * UTC before calling the action. The server refuses any value without an
 * explicit offset, because a zone-less timestamp is ambiguous: interpreted as
 * UTC it fires at the wrong instant for every user outside UTC (the string
 * comparison in the due-selection query would also be meaningless).
 *
 * Canonical form: `Date.prototype.toISOString()` — fixed width, always UTC,
 * always millisecond precision, so lexicographic order equals chronological
 * order in the `scheduled_at <= now` comparison.
 */

const EXPLICIT_OFFSET_PATTERN = /(Z|[+-]\d{2}:\d{2})$/i;

export function parseScheduledInstant(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || !EXPLICIT_OFFSET_PATTERN.test(trimmed)) return null;

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;

  return parsed.toISOString();
}
