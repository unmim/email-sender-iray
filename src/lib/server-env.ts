import { env as workersEnv } from "cloudflare:workers";

const TRUTHY = new Set(["1", "true", "yes", "on"]);

export function readServerEnv(name: string): string | undefined {
  const fromBinding = (workersEnv as unknown as Record<string, unknown>)[name];
  if (typeof fromBinding === "string" && fromBinding.length > 0) return fromBinding;
  const fromProcess = typeof process === "undefined" ? undefined : process.env?.[name];
  return fromProcess && fromProcess.length > 0 ? fromProcess : undefined;
}

/**
 * Parses an on/off environment flag.
 *
 * Only the explicit truthy spellings count as "on"; anything else (including
 * an unset variable) is "off". Shared so every feature switch in the app
 * interprets the same spellings the same way.
 */
export function isTruthyEnvFlag(value: string | undefined): boolean {
  return value ? TRUTHY.has(value.trim().toLowerCase()) : false;
}
