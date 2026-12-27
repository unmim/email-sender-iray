import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PerfServerError } from "./errors.ts";

const REMOTE_ONLY_BINDINGS = ["ai", "send_email"] as const;
const BUILD_CONFIG_POINTERS = ["configPath", "userConfigPath"] as const;
const DROPPED_KEYS: readonly string[] = [...REMOTE_ONLY_BINDINGS, ...BUILD_CONFIG_POINTERS];

export type WranglerBuildConfig = Record<string, unknown>;

function isWranglerConfig(value: unknown): value is WranglerBuildConfig {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBuildConfig(buildConfigPath: string): WranglerBuildConfig {
  if (!existsSync(buildConfigPath)) {
    throw new PerfServerError("dist/server/wrangler.json not found — run the build first");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(buildConfigPath, "utf8"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new PerfServerError(`dist/server/wrangler.json is not valid JSON: ${detail}`);
  }
  if (!isWranglerConfig(parsed)) {
    throw new PerfServerError("dist/server/wrangler.json must contain a JSON object");
  }
  return parsed;
}

export function buildPerfDevConfig(buildConfig: WranglerBuildConfig): WranglerBuildConfig {
  const perfConfig: WranglerBuildConfig = { ...buildConfig };
  for (const key of DROPPED_KEYS) {
    delete perfConfig[key];
  }
  return perfConfig;
}

export function writePerfDevConfig(rootDir: string): string {
  const buildConfigPath = resolve(rootDir, "dist", "server", "wrangler.json");
  const perfConfigPath = resolve(rootDir, "dist", "server", "wrangler.perf.json");
  const perfConfig = buildPerfDevConfig(readBuildConfig(buildConfigPath));
  writeFileSync(perfConfigPath, `${JSON.stringify(perfConfig, null, 2)}\n`, "utf8");
  return perfConfigPath;
}
