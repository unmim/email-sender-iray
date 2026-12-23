import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { parsePerfArgs, PerfUsageError, USAGE_TEXT } from "./lib/args.ts";
import { loadPerfConfig, PerfConfigError, type PerfConfig } from "./lib/config.ts";
import { compareSummaries } from "./lib/compare.ts";
import { launchBrowser, runScenario, ScenarioError } from "./lib/collect.ts";
import { ensureAdminUser } from "./lib/bootstrap.ts";
import {
  BaselineError,
  readBaseline,
  writeBaseline,
  writeReportText,
  writeRunSummary,
  writeScenarioResult,
} from "./lib/fs-store.ts";
import { renderReport } from "./lib/report.ts";
import {
  applyLocalMigrations,
  ensurePortAvailable,
  PerfServerError,
  rewriteDevVarsUrls,
  runManagedBuild,
  startManagedServer,
  type ManagedServer,
} from "./lib/server.ts";
import { getScenario, SCENARIOS, type ScenarioDefinition } from "./lib/scenarios.ts";
import type { Baseline, RunSummaryFile, ScenarioResult } from "./lib/types.ts";

const PERF_DIR = import.meta.dirname;
const ROOT_DIR = resolve(PERF_DIR, "..");
const RESULTS_DIR = resolve(PERF_DIR, "results");
const BASELINE_DIR = resolve(PERF_DIR, "baseline");
const GLOBAL_TIMEOUT_MS = 15 * 60 * 1000;

let activeServer: ManagedServer | null = null;

interface CliOutcome {
  code: number;
}

function fail(message: string): CliOutcome {
  console.error(`[perf] error: ${message}`);
  return { code: 2 };
}

function readAdminCredentials(): { email: string; password: string } | null {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) return { email, password };
  const envLocalPath = resolve(ROOT_DIR, ".env.local");
  if (!existsSync(envLocalPath)) return null;
  const vars: Record<string, string> = {};
  for (const line of readFileSync(envLocalPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (match) {
      const key = match[1];
      const value = match[2];
      if (key !== undefined && value !== undefined) {
        vars[key] = value;
      }
    }
  }
  if (vars.ADMIN_EMAIL && vars.ADMIN_PASSWORD) {
    return { email: vars.ADMIN_EMAIL, password: vars.ADMIN_PASSWORD };
  }
  return null;
}

interface Selection {
  scenarios: ScenarioDefinition[];
  skipped: string[];
}

function selectScenarios(
  requestedKeys: string[] | null,
  config: PerfConfig,
): Selection | CliOutcome {
  const keys = requestedKeys === null ? config.scenarios.default : requestedKeys;
  const admin = readAdminCredentials();
  const scenarios: ScenarioDefinition[] = [];
  const skipped: string[] = [];
  for (const key of keys) {
    const scenario = getScenario(key);
    if (scenario === null) {
      return fail(
        `unknown scenario key "${key}" (valid: ${SCENARIOS.map((entry) => entry.key).join(", ")})`,
      );
    }
    if (scenario.requiresAdmin && admin === null) {
      if (requestedKeys !== null) {
        return fail(
          `scenario ${key} requires ADMIN_EMAIL/ADMIN_PASSWORD (process env or .env.local)`,
        );
      }
      skipped.push(`${scenario.name} (admin credentials unavailable)`);
      continue;
    }
    scenarios.push(scenario);
  }
  if (scenarios.length === 0 && skipped.length === 0) {
    return fail("no scenarios selected");
  }
  return { scenarios, skipped };
}

function verifyBrowserAvailable(): CliOutcome | null {
  const executable = chromium.executablePath();
  if (!existsSync(executable)) {
    return fail(
      `Playwright chromium is not installed (expected at ${executable}). Run: npx playwright install chromium`,
    );
  }
  return null;
}

async function prepareManagedServer(
  config: PerfConfig,
  noBuild: boolean,
): Promise<ManagedServer | CliOutcome> {
  const { host, port } = config.server;
  try {
    await ensurePortAvailable(host, port);
    if (!noBuild) {
      console.log(`[perf] building (pnpm build)...`);
      await runManagedBuild(ROOT_DIR, RESULTS_DIR);
    } else {
      if (!existsSync(resolve(ROOT_DIR, "dist", "server", "wrangler.json"))) {
        return fail(
          "--no-build was requested but dist/server/wrangler.json does not exist — run a build first",
        );
      }
    }
    rewriteDevVarsUrls(ROOT_DIR, host, port);
    if (config.server.applyMigrations) {
      await applyLocalMigrations(ROOT_DIR, config.server.d1DatabaseName, RESULTS_DIR);
    }
    console.log(`[perf] starting server on ${host}:${port}...`);
    return await startManagedServer({
      rootDir: ROOT_DIR,
      host,
      port,
      readinessPath: config.server.readinessPath,
      startTimeoutMs: config.server.startTimeoutMs,
      resultsDir: RESULTS_DIR,
    });
  } catch (error) {
    if (error instanceof PerfServerError) {
      return fail(error.message);
    }
    return fail(error instanceof Error ? error.message : String(error));
  }
}

async function main(): Promise<CliOutcome> {
  const argv = process.argv.slice(2);
  let args;
  try {
    args = parsePerfArgs(argv);
  } catch (error) {
    if (error instanceof PerfUsageError) {
      console.error(error.message);
      console.error(USAGE_TEXT);
      return { code: 2 };
    }
    throw error;
  }
  if (args.help) {
    console.log(USAGE_TEXT);
    return { code: 0 };
  }

  let config: PerfConfig;
  try {
    config = loadPerfConfig(PERF_DIR);
  } catch (error) {
    if (error instanceof PerfConfigError) {
      return fail(error.message);
    }
    throw error;
  }

  const selection = selectScenarios(args.scenarios, config);
  if ("code" in selection) return selection;
  const { scenarios, skipped } = selection;

  const externalUrl = args.url ?? process.env.PERF_BASE_URL ?? null;
  const mode = externalUrl === null ? "managed-prod" : "external";

  const baselines = new Map<string, Baseline | null>();
  const missing: string[] = [];
  for (const scenario of scenarios) {
    try {
      const baseline = readBaseline(BASELINE_DIR, scenario.name);
      baselines.set(scenario.key, baseline);
      if (baseline === null && !args.updateBaseline && args.requireBaseline) {
        missing.push(scenario.name);
      }
    } catch (error) {
      if (error instanceof BaselineError) {
        if (args.updateBaseline) {
          baselines.set(scenario.key, null);
          continue;
        }
        return fail(`baseline for ${scenario.name} is invalid: ${error.message}`);
      }
      throw error;
    }
  }
  if (missing.length > 0) {
    return fail(
      `no baseline recorded for: ${missing.join(", ")} — run pnpm perf:update-baseline first`,
    );
  }

  mkdirSync(RESULTS_DIR, { recursive: true });

  let server: ManagedServer | null = null;
  const startedAt = new Date().toISOString();
  const results: ScenarioResult[] = [];
  const summaryEntries: RunSummaryFile["scenarios"] = [];

  try {
    if (mode === "managed-prod") {
      const browserCheck = verifyBrowserAvailable();
      if (browserCheck !== null) return browserCheck;
      const prepared = await prepareManagedServer(config, args.noBuild);
      if ("code" in prepared) return prepared;
      server = prepared;
      activeServer = server;
    }
    const baseURL = externalUrl ?? server?.baseURL;
    if (baseURL === undefined) {
      return fail("no server URL resolved");
    }

    const admin = readAdminCredentials();
    if (scenarios.some((scenario) => scenario.requiresAdmin) && admin !== null) {
      try {
        await ensureAdminUser(baseURL, admin);
      } catch (error) {
        if (error instanceof PerfServerError) {
          return fail(error.message);
        }
        throw error;
      }
    }

    const browser = await launchBrowser();
    try {
      for (const scenario of scenarios) {
        console.log(`[perf] running scenario ${scenario.key} (${scenario.name})...`);
        try {
          const captured = await runScenario({
            browser,
            scenarioKey: scenario.key,
            scenarioName: scenario.name,
            baseURL,
            settleMs: config.scenarios.settleMs,
            timeoutMs: config.scenarios.perScenarioTimeoutMs,
            mode,
            admin: scenario.requiresAdmin ? readAdminCredentials() : null,
            run: scenario.run,
          });
          const baseline = baselines.get(scenario.key) ?? null;
          const comparison = compareSummaries(config, scenario.key, baseline, captured.summary);
          const result: ScenarioResult = {
            summary: captured.summary,
            requests: captured.requests,
            comparison,
          };
          results.push(result);
          writeScenarioResult(RESULTS_DIR, result);
          summaryEntries.push({
            scenario: scenario.name,
            verdict: comparison.verdict,
            findingsWarn: comparison.findings.filter((finding) => finding.level === "warn").length,
            findingsFail: comparison.findings.filter((finding) => finding.level === "fail").length,
            error: null,
          });
          console.log(
            `[perf]   ${scenario.name}: ${String(captured.summary.metrics.workerRequests)} worker requests, ` +
              `verdict ${comparison.verdict}`,
          );
        } catch (error) {
          const message =
            error instanceof ScenarioError
              ? error.message
              : error instanceof Error
                ? error.message
                : String(error);
          console.error(`[perf]   ${scenario.name} errored: ${message}`);
          summaryEntries.push({
            scenario: scenario.name,
            verdict: "error",
            findingsWarn: 0,
            findingsFail: 0,
            error: message,
          });
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    if (server !== null) {
      await server.stop().catch((error: unknown) => {
        console.error(
          `[perf] warning: server cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
      console.log("[perf] server stopped");
    }
  }

  const finishedAt = new Date().toISOString();
  const hasError = summaryEntries.some((entry) => entry.verdict === "error");
  const hasFail = summaryEntries.some((entry) => entry.verdict === "fail");
  const hasWarn = summaryEntries.some((entry) => entry.verdict === "warn");
  const overall: RunSummaryFile["overall"] = hasError
    ? "error"
    : hasFail
      ? "fail"
      : hasWarn
        ? "warn"
        : "pass";

  const report = renderReport({
    startedAt,
    finishedAt,
    mode,
    baseURL: externalUrl ?? server?.baseURL ?? "",
    results,
    skipped,
  });
  const summaryFile: RunSummaryFile = {
    schemaVersion: 1,
    startedAt,
    finishedAt,
    mode,
    baseURL: externalUrl ?? server?.baseURL ?? "",
    overall,
    scenarios: summaryEntries,
    skipped,
  };
  writeRunSummary(RESULTS_DIR, summaryFile);
  writeReportText(RESULTS_DIR, report);

  if (args.updateBaseline) {
    for (const result of results) {
      writeBaseline(BASELINE_DIR, result.summary);
      console.log(`[perf] baseline updated: ${result.summary.scenario}`);
    }
  }

  if (args.json) {
    console.log(JSON.stringify(summaryFile, null, 2));
  } else {
    console.log(report);
  }

  if (hasError) return { code: 2 };
  if (hasFail) return { code: 1 };
  if (hasWarn && args.strict) return { code: 1 };
  return { code: 0 };
}

const watchdog = setTimeout(() => {
  console.error("[perf] global timeout exceeded — aborting");
  void (async () => {
    if (activeServer !== null) {
      await activeServer.stop().catch(() => undefined);
    }
    process.exit(2);
  })();
}, GLOBAL_TIMEOUT_MS);
watchdog.unref();

main()
  .then((outcome) => {
    process.exit(outcome.code);
  })
  .catch((error: unknown) => {
    console.error(
      `[perf] unexpected failure: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    process.exit(2);
  });
