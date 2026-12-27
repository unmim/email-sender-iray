import { microsToUsd, usdToMicros } from "@/lib/provider-cost";

export type ParsedCost = { ok: true; value: string | null } | { ok: false; message: string };

export const INVALID_COST_MESSAGE =
  "Cost must be a USD amount with up to 6 decimals — leave blank to use the provider list price.";

/**
 * Parses the provider cost-override form field. An empty field means "use the
 * catalog list price"; any other value must be a USD amount with at most 6
 * decimals. The conversion is exact integer math (no floating point).
 */
export function parseCostInput(raw: string | null | undefined): ParsedCost {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  const micros = usdToMicros(trimmed);
  if (micros === null) {
    return { ok: false, message: INVALID_COST_MESSAGE };
  }
  if (micros === "0") {
    return { ok: true, value: null };
  }
  return { ok: true, value: micros };
}

/**
 * Renders a stored micro-USD override back into the form's USD field.
 */
export function formatCostInput(micros: string | null | undefined): string {
  if (!micros) return "";
  return microsToUsd(micros);
}
