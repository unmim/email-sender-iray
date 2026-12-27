export interface ProviderLimitInput {
  dailyLimit?: number | null;
  monthlyLimit?: number | null;
}

export type ProviderLimitValidation =
  | { ok: true; dailyLimit: number | null; monthlyLimit: number | null }
  | { ok: false; message: string };

function normalizeLimit(value: number | null | undefined): number | null | undefined {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0) return undefined;
  return value;
}

/**
 * Validates the per-connection send quotas. `null` means unlimited; `0` is a
 * valid (blocking) limit, so every comparison must use `null`-checks rather
 * than truthiness.
 */
export function validateProviderLimits(input: ProviderLimitInput): ProviderLimitValidation {
  const dailyLimit = normalizeLimit(input.dailyLimit);
  if (dailyLimit === undefined) {
    return { ok: false, message: "dailyLimit must be a non-negative whole number of emails" };
  }

  const monthlyLimit = normalizeLimit(input.monthlyLimit);
  if (monthlyLimit === undefined) {
    return { ok: false, message: "monthlyLimit must be a non-negative whole number of emails" };
  }

  if (dailyLimit !== null && monthlyLimit !== null && dailyLimit > monthlyLimit) {
    return { ok: false, message: "dailyLimit cannot exceed monthlyLimit" };
  }

  return { ok: true, dailyLimit, monthlyLimit };
}
