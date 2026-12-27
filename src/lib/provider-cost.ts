/**
 * Estimated provider cost — the single source of truth for every cost figure
 * ESIray reports.
 *
 * Three concepts are deliberately kept apart:
 * - **estimated provider cost** — a micro-USD estimate of what one email
 *   costs at the provider (reporting and routing hint, never billed),
 * - **actual provider charges** — the customer's own provider invoice, which
 *   ESIray never sees and must never present as known,
 * - **the amount ESIray bills** — the monthly plan price only; every plan has
 *   a hard monthly email cap and no overage charge exists.
 *
 * The estimate resolves in one direction: an explicit per-connection override
 * wins, the catalog list price is the default, and the adapter's own constant
 * is the last-resort fallback. `"0"` is the "no price known" sentinel — it is
 * never presented as "$0.00 free".
 */

export const UNKNOWN_COST_MICROS = "0";

const MICROS_PER_USD = 1_000_000n;
const USD_DECIMALS = 6;

export interface CostCandidates {
  overrideMicros?: string | null;
  catalogMicros?: string | null;
  adapterMicros?: string | null;
}

/**
 * A cost is usable only when it is a whole, positive number of micro-USD.
 * `"0"`, `null` and malformed values all mean "no price known" and are
 * skipped, so the next source in the chain is consulted.
 */
export function isKnownCostMicros(value: string | null | undefined): boolean {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return false;
  return BigInt(value) > 0n;
}

/**
 * Resolves the estimated cost of one email: override → catalog list price →
 * adapter constant → `"0"` (unknown).
 */
export function resolveEstimatedCostMicros(candidates: CostCandidates): string {
  const ordered = [candidates.overrideMicros, candidates.catalogMicros, candidates.adapterMicros];
  for (const candidate of ordered) {
    if (isKnownCostMicros(candidate)) {
      return candidate as string;
    }
  }
  return UNKNOWN_COST_MICROS;
}

/**
 * Scales a per-email estimate to a message that is addressed to several
 * recipients.
 *
 * Providers bill per recipient, so a message to N recipients costs N times
 * the per-email estimate. The arithmetic stays in BigInt so the estimate
 * never loses precision, and a malformed estimate stays "unknown" rather
 * than becoming a wrong number.
 */
export function scaleEstimatedCostMicros(micros: string, recipients: number): string {
  if (!/^\d+$/.test(micros)) return UNKNOWN_COST_MICROS;
  const count = Math.max(0, Math.floor(recipients));
  if (count === 0) return UNKNOWN_COST_MICROS;
  return (BigInt(micros) * BigInt(count)).toString();
}

export type CostOverrideValidation =
  { ok: true; value: string | null } | { ok: false; message: string };

/**
 * Validates a per-connection cost override. `null` (or an empty value) means
 * "use the catalog list price"; `"0"` means the same thing, because a zero
 * estimate is never a price.
 */
export function validateCostOverrideMicros(
  value: string | null | undefined,
): CostOverrideValidation {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  if (!/^\d+$/.test(value)) {
    return {
      ok: false,
      message: "costOverrideMicros must be a whole number of micro-USD (0 = use the list price)",
    };
  }
  const micros = BigInt(value);
  if (micros === 0n) {
    return { ok: true, value: null };
  }
  return { ok: true, value: micros.toString() };
}

/**
 * Converts micro-USD to a USD string with 6 decimals. The conversion is
 * exact (integer arithmetic) and truncates — a displayed estimate never
 * exceeds the recorded estimate.
 */
export function microsToUsd(micros: string): string {
  const value = normalizeCostString(micros);
  if (value === null) return "0.000000";
  const whole = value / MICROS_PER_USD;
  const fraction = (value % MICROS_PER_USD).toString().padStart(USD_DECIMALS, "0");
  return `${whole}.${fraction}`;
}

/**
 * The USD form of an estimated cost for API responses. `null` means "no
 * estimate available" — never "$0.00".
 */
export function estimatedCostUsdOrNull(micros: string | null | undefined): string | null {
  if (micros === null || micros === undefined || micros === "") return null;
  const usd = microsToUsd(micros);
  return usd === "0.000000" ? null : usd;
}

/**
 * Parses a USD amount into micro-USD without touching a floating point
 * number. Returns `null` when the input is not a plain decimal amount with
 * at most 6 decimals.
 */
export function usdToMicros(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;

  const [wholePart = "0", fractionPart = ""] = trimmed.split(".");
  if (fractionPart.length > USD_DECIMALS) return null;

  const micros =
    BigInt(wholePart) * MICROS_PER_USD + BigInt(fractionPart.padEnd(USD_DECIMALS, "0"));
  return micros.toString();
}

/**
 * Formats micro-USD for display, truncating to `fractionDigits` decimals.
 * `"0"` (no price known) renders as `"Unknown"`, never as a price. When the
 * requested precision would truncate a real estimate to zero, the display
 * widens to the first precision that shows a non-zero amount — a known price
 * is never rendered as "$0.0000".
 */
export function formatEstimatedCost(micros: string | null | undefined, fractionDigits = 6): string {
  if (micros === null || micros === undefined || micros === "") return "—";
  const value = normalizeCostString(micros);
  if (value === null) return "—";
  if (value === 0n) return "Unknown";

  const digits = Math.min(Math.max(Math.trunc(fractionDigits), 0), USD_DECIMALS);
  let effectiveDigits = digits;
  let scale = 10n ** BigInt(USD_DECIMALS - effectiveDigits);
  while (value < scale && effectiveDigits < USD_DECIMALS) {
    scale /= 10n;
    effectiveDigits += 1;
  }

  const scaled = value / scale;
  const base = 10n ** BigInt(effectiveDigits);
  const whole = scaled / base;
  const fraction = (scaled % base).toString().padStart(effectiveDigits, "0");
  return effectiveDigits > 0 ? `$${whole}.${fraction}` : `$${whole}`;
}

/**
 * Normalizes a stored cost string to a non-negative integer, or `null` when
 * the value is missing or malformed.
 */
function normalizeCostString(micros: string): bigint | null {
  if (!/^\d+$/.test(micros)) return null;
  return BigInt(micros);
}
