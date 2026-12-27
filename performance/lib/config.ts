import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export class PerfConfigError extends Error {}

export interface WorkerRequestThresholds {
  warnAbsolute: number;
  warnPercent: number;
  failAbsolute: number;
  failPercent: number;
}

export interface CountThresholds {
  warn: number;
  fail: number;
}

export interface PerfConfig {
  server: {
    port: number;
    host: string;
    startTimeoutMs: number;
    readinessPath: string;
    applyMigrations: boolean;
    d1DatabaseName: string;
  };
  scenarios: {
    default: string[];
    perScenarioTimeoutMs: number;
    settleMs: number;
  };
  thresholds: {
    workerRequests: WorkerRequestThresholds;
    requestKeyIncrease: "warn" | "off";
    newDuplicateKey: "warn" | "off";
    unexpected4xx: CountThresholds;
    failedRequests: CountThresholds;
    status5xx: "fail" | "warn" | "off";
    durationPercentWarn: number;
    durationAbsoluteFloorMs: number;
  };
  expectedStatuses: Record<string, Record<string, number>>;
}

function readPositiveInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new PerfConfigError(`performance/perf.config.json: ${field} must be a positive integer`);
  }
  return value;
}

function readString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new PerfConfigError(`performance/perf.config.json: ${field} must be a non-empty string`);
  }
  return value;
}

function readBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new PerfConfigError(`performance/perf.config.json: ${field} must be a boolean`);
  }
  return value;
}

function readStringArray(value: unknown, field: string): string[] {
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "string" || item.length === 0)
  ) {
    throw new PerfConfigError(
      `performance/perf.config.json: ${field} must be an array of non-empty strings`,
    );
  }
  return value as string[];
}

function readCountThresholds(value: unknown, field: string): CountThresholds {
  if (typeof value !== "object" || value === null) {
    throw new PerfConfigError(`performance/perf.config.json: ${field} must be { warn, fail }`);
  }
  const record = value as Record<string, unknown>;
  return {
    warn: readPositiveInt(record.warn, `${field}.warn`),
    fail: readPositiveInt(record.fail, `${field}.fail`),
  };
}

function readWorkerThresholds(value: unknown, field: string): WorkerRequestThresholds {
  if (typeof value !== "object" || value === null) {
    throw new PerfConfigError(
      `performance/perf.config.json: ${field} must be { warnAbsolute, warnPercent, failAbsolute, failPercent }`,
    );
  }
  const record = value as Record<string, unknown>;
  return {
    warnAbsolute: readPositiveInt(record.warnAbsolute, `${field}.warnAbsolute`),
    warnPercent: readPositiveInt(record.warnPercent, `${field}.warnPercent`),
    failAbsolute: readPositiveInt(record.failAbsolute, `${field}.failAbsolute`),
    failPercent: readPositiveInt(record.failPercent, `${field}.failPercent`),
  };
}

function readToggle(value: unknown, field: string): "warn" | "off" {
  if (value !== "warn" && value !== "off") {
    throw new PerfConfigError(`performance/perf.config.json: ${field} must be "warn" or "off"`);
  }
  return value;
}

function readSeverity(value: unknown, field: string): "fail" | "warn" | "off" {
  if (value !== "fail" && value !== "warn" && value !== "off") {
    throw new PerfConfigError(
      `performance/perf.config.json: ${field} must be "fail", "warn" or "off"`,
    );
  }
  return value;
}

function readExpectedStatuses(value: unknown): Record<string, Record<string, number>> {
  if (typeof value !== "object" || value === null) {
    throw new PerfConfigError("performance/perf.config.json: expectedStatuses must be an object");
  }
  const result: Record<string, Record<string, number>> = {};
  for (const [scenarioKey, statuses] of Object.entries(value as Record<string, unknown>)) {
    if (typeof statuses !== "object" || statuses === null) {
      throw new PerfConfigError(
        `performance/perf.config.json: expectedStatuses.${scenarioKey} must be an object`,
      );
    }
    const parsed: Record<string, number> = {};
    for (const [status, count] of Object.entries(statuses as Record<string, unknown>)) {
      parsed[status] = readPositiveInt(count, `expectedStatuses.${scenarioKey}.${status}`);
    }
    result[scenarioKey] = parsed;
  }
  return result;
}

export function parsePerfConfig(raw: unknown): PerfConfig {
  if (typeof raw !== "object" || raw === null) {
    throw new PerfConfigError("performance/perf.config.json: root must be an object");
  }
  const root = raw as Record<string, unknown>;
  const serverRaw = root.server;
  const scenariosRaw = root.scenarios;
  const thresholdsRaw = root.thresholds;
  if (typeof serverRaw !== "object" || serverRaw === null) {
    throw new PerfConfigError("performance/perf.config.json: server section is required");
  }
  if (typeof scenariosRaw !== "object" || scenariosRaw === null) {
    throw new PerfConfigError("performance/perf.config.json: scenarios section is required");
  }
  if (typeof thresholdsRaw !== "object" || thresholdsRaw === null) {
    throw new PerfConfigError("performance/perf.config.json: thresholds section is required");
  }
  const server = serverRaw as Record<string, unknown>;
  const scenarios = scenariosRaw as Record<string, unknown>;
  const thresholds = thresholdsRaw as Record<string, unknown>;
  const unexpected4xxRaw = thresholds.unexpected4xx;
  const failedRequestsRaw = thresholds.failedRequests;
  if (unexpected4xxRaw === undefined || failedRequestsRaw === undefined) {
    throw new PerfConfigError(
      "performance/perf.config.json: thresholds.unexpected4xx and thresholds.failedRequests are required",
    );
  }
  return {
    server: {
      port: readPositiveInt(server.port, "server.port"),
      host: readString(server.host, "server.host"),
      startTimeoutMs: readPositiveInt(server.startTimeoutMs, "server.startTimeoutMs"),
      readinessPath: readString(server.readinessPath, "server.readinessPath"),
      applyMigrations: readBoolean(server.applyMigrations, "server.applyMigrations"),
      d1DatabaseName: readString(server.d1DatabaseName, "server.d1DatabaseName"),
    },
    scenarios: {
      default: readStringArray(scenarios.default, "scenarios.default"),
      perScenarioTimeoutMs: readPositiveInt(
        scenarios.perScenarioTimeoutMs,
        "scenarios.perScenarioTimeoutMs",
      ),
      settleMs: readPositiveInt(scenarios.settleMs, "scenarios.settleMs"),
    },
    thresholds: {
      workerRequests: readWorkerThresholds(thresholds.workerRequests, "thresholds.workerRequests"),
      requestKeyIncrease: readToggle(
        thresholds.requestKeyIncrease,
        "thresholds.requestKeyIncrease",
      ),
      newDuplicateKey: readToggle(thresholds.newDuplicateKey, "thresholds.newDuplicateKey"),
      unexpected4xx: readCountThresholds(unexpected4xxRaw, "thresholds.unexpected4xx"),
      failedRequests: readCountThresholds(failedRequestsRaw, "thresholds.failedRequests"),
      status5xx: readSeverity(thresholds.status5xx, "thresholds.status5xx"),
      durationPercentWarn: readPositiveInt(
        thresholds.durationPercentWarn,
        "thresholds.durationPercentWarn",
      ),
      durationAbsoluteFloorMs: readPositiveInt(
        thresholds.durationAbsoluteFloorMs,
        "thresholds.durationAbsoluteFloorMs",
      ),
    },
    expectedStatuses: readExpectedStatuses(root.expectedStatuses ?? {}),
  };
}

export function loadPerfConfig(perfDir: string): PerfConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolve(perfDir, "perf.config.json"), "utf8"));
  } catch (error) {
    throw new PerfConfigError(
      `performance/perf.config.json could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const config = parsePerfConfig(raw);
  return applyEnvOverrides(config);
}

export function applyEnvOverrides(
  config: PerfConfig,
  env: Record<string, string | undefined> = process.env,
): PerfConfig {
  const overridden: PerfConfig = {
    ...config,
    server: { ...config.server },
  };
  if (env.PERF_PORT) {
    const port = Number.parseInt(env.PERF_PORT, 10);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new PerfConfigError(`PERF_PORT must be a valid port number, got "${env.PERF_PORT}"`);
    }
    overridden.server.port = port;
  }
  if (env.PERF_START_TIMEOUT_MS) {
    const ms = Number.parseInt(env.PERF_START_TIMEOUT_MS, 10);
    if (!Number.isInteger(ms) || ms <= 0) {
      throw new PerfConfigError(
        `PERF_START_TIMEOUT_MS must be a positive integer, got "${env.PERF_START_TIMEOUT_MS}"`,
      );
    }
    overridden.server.startTimeoutMs = ms;
  }
  return overridden;
}
