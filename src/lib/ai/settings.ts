/**
 * Parsing helpers for the per-organization AI settings row.
 *
 * Shared by the dashboard actions and the automation runner (which executes
 * in the jobs Worker), so the allowlist and the fallback list are interpreted
 * identically in both.
 */

import { getAiModel, isAiProviderId } from "./catalog";
import { AI_MAX_FALLBACK_TARGETS } from "./config";
import type { AiTarget } from "./failover";

export function parseAllowedProfileIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Inspects the stored explicit fallback list.
 *
 * `targets` are the entries that are still supported by the catalog;
 * `invalid` names the entries that are not (`provider/model`) so the UI can
 * tell the organization that a configured fallback was removed instead of
 * silently shrinking the failover chain.
 */
export function inspectAiModelTargets(raw: string | null | undefined): {
  targets: AiTarget[];
  invalid: string[];
} {
  const targets: AiTarget[] = [];
  const invalid: string[] = [];
  if (!raw) return { targets, invalid };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { targets, invalid };
  }
  if (!Array.isArray(parsed)) return { targets, invalid };
  for (const entry of parsed) {
    if (targets.length >= AI_MAX_FALLBACK_TARGETS) break;
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as { provider?: unknown; model?: unknown };
    if (typeof candidate.provider !== "string" || typeof candidate.model !== "string") continue;
    const label = `${candidate.provider}/${candidate.model}`;
    if (!isAiProviderId(candidate.provider) || !getAiModel(candidate.provider, candidate.model)) {
      invalid.push(label);
      continue;
    }
    const duplicate = targets.some(
      (target) => target.provider === candidate.provider && target.model === candidate.model,
    );
    if (!duplicate) targets.push({ provider: candidate.provider, model: candidate.model });
  }
  return { targets, invalid };
}

/**
 * Parses the stored explicit fallback list. Unknown providers/models are
 * dropped defensively: a catalog removal must not crash settings reads, and
 * the execution path validates the surviving targets again. Use
 * `inspectAiModelTargets` when the dropped entries must be reported.
 */
export function parseAiModelTargets(raw: string | null | undefined): AiTarget[] {
  return inspectAiModelTargets(raw).targets;
}
