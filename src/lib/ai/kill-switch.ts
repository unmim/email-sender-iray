/**
 * Emergency kill switch for the operator-funded built-in AI provider.
 * Personal-key providers and manual composition are never affected.
 */

interface KillSwitchEnv {
  AI_BUILTIN_KILLSWITCH?: string;
}

const TRUTHY_VALUES = new Set(["1", "true", "yes", "on"]);

function isTruthy(raw: string | undefined): boolean {
  return typeof raw === "string" && TRUTHY_VALUES.has(raw.trim().toLowerCase());
}

let cached: boolean | null = null;

export function resetKillSwitchCache(): void {
  cached = null;
}

export async function isBuiltinAiDisabled(): Promise<boolean> {
  if (cached !== null) return cached;
  try {
    const { env } = await import("cloudflare:workers");
    cached = isTruthy((env as KillSwitchEnv).AI_BUILTIN_KILLSWITCH);
    if (cached) return cached;
  } catch {
    // Non-Workers runtime (unit tests / plain Node) — fall through to process.env.
  }
  const nodeEnv = (globalThis as { process?: { env?: KillSwitchEnv } }).process?.env;
  cached = isTruthy(nodeEnv?.AI_BUILTIN_KILLSWITCH);
  return cached;
}
