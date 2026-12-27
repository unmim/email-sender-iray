import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Baseline, RunSummaryFile, ScenarioResult } from "./types.ts";
import { SCHEMA_VERSION } from "./types.ts";

export class BaselineError extends Error {}

export class BaselineVersionError extends BaselineError {}

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new BaselineError(
      `could not read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function writeJsonFile(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function assertSummaryShape(value: unknown, path: string): Baseline {
  if (typeof value !== "object" || value === null) {
    throw new BaselineError(`${path} is not a valid summary object`);
  }
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== SCHEMA_VERSION) {
    throw new BaselineVersionError(
      `${path} has schemaVersion ${String(record.schemaVersion)}, expected ${SCHEMA_VERSION} — regenerate the baseline`,
    );
  }
  if (
    typeof record.scenario !== "string" ||
    typeof record.metrics !== "object" ||
    record.metrics === null
  ) {
    throw new BaselineError(`${path} is missing scenario or metrics`);
  }
  return value as Baseline;
}

export function baselinePath(baselineDir: string, scenarioName: string): string {
  return resolve(baselineDir, `${scenarioName}.json`);
}

export function readBaseline(baselineDir: string, scenarioName: string): Baseline | null {
  const path = baselinePath(baselineDir, scenarioName);
  if (!existsSync(path)) return null;
  return assertSummaryShape(readJsonFile(path), path);
}

export function writeBaseline(baselineDir: string, baseline: Baseline): void {
  mkdirSync(baselineDir, { recursive: true });
  writeJsonFile(baselinePath(baselineDir, baseline.scenario), baseline);
}

export function writeScenarioResult(resultsDir: string, result: ScenarioResult): void {
  mkdirSync(resultsDir, { recursive: true });
  writeJsonFile(resolve(resultsDir, `${result.summary.scenario}.json`), result);
}

export function writeRunSummary(resultsDir: string, summary: RunSummaryFile): void {
  mkdirSync(resultsDir, { recursive: true });
  writeJsonFile(resolve(resultsDir, "summary.json"), summary);
}

export function writeReportText(resultsDir: string, text: string): void {
  mkdirSync(resultsDir, { recursive: true });
  writeFileSync(resolve(resultsDir, "report.txt"), text, "utf8");
}
