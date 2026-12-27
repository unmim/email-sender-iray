export type ParsedLimit = { ok: true; value: number | null } | { ok: false };

/**
 * Parses a send-limit form field. An empty field means "unlimited" (`null`);
 * any other value must be a whole, non-negative number of emails.
 */
export function parseLimitInput(raw: string | null | undefined): ParsedLimit {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    return { ok: false };
  }
  return { ok: true, value };
}

export function formatLimitInput(value: number | null): string {
  return value === null ? "" : String(value);
}
