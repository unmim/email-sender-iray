const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Converts the value of a `datetime-local` input (browser-local wall clock,
 * no offset) into the absolute instant it denotes.
 *
 * `new Date("2026-11-05T14:30")` is defined by ECMA-262 to be the **local**
 * time in the running browser, which is exactly the user's intent — and the
 * browser resolves the offset for that date, so a daylight-saving transition
 * between now and the scheduled date is handled correctly.
 *
 * Returns `null` for anything that is not a local date-time value, so the
 * caller can reject it instead of sending an ambiguous timestamp.
 */
export function localDateTimeToInstant(value: string): string | null {
  const trimmed = value.trim();
  const match = LOCAL_DATE_TIME_PATTERN.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;

  const roundTrips =
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day &&
    parsed.getHours() === hour &&
    parsed.getMinutes() === minute &&
    parsed.getSeconds() === second;
  if (!roundTrips) return null;

  return parsed.toISOString();
}
