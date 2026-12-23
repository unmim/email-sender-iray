import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import {
  applyEnvOverrides,
  loadPerfConfig,
  parsePerfConfig,
  PerfConfigError,
} from "../../../performance/lib/config.ts";

const VALID_CONFIG = {
  server: {
    port: 3311,
    host: "127.0.0.1",
    startTimeoutMs: 120000,
    readinessPath: "/api/auth/ok",
    applyMigrations: true,
    d1DatabaseName: "esiray-db-dev",
  },
  scenarios: {
    default: ["A", "B"],
    perScenarioTimeoutMs: 90000,
    settleMs: 3000,
  },
  thresholds: {
    workerRequests: { warnAbsolute: 2, warnPercent: 20, failAbsolute: 5, failPercent: 50 },
    requestKeyIncrease: "warn",
    newDuplicateKey: "warn",
    unexpected4xx: { warn: 1, fail: 3 },
    failedRequests: { warn: 1, fail: 3 },
    status5xx: "fail",
    durationPercentWarn: 30,
    durationAbsoluteFloorMs: 1000,
  },
  expectedStatuses: { C: { "401": 1 } },
};

describe("parsePerfConfig", () => {
  it("parses a valid config", () => {
    const config = parsePerfConfig(VALID_CONFIG);
    expect(config.server.port).toBe(3311);
    expect(config.thresholds.workerRequests.failPercent).toBe(50);
    expect(config.expectedStatuses.C).toEqual({ "401": 1 });
  });

  it("defaults expectedStatuses to empty when absent", () => {
    const config = parsePerfConfig({ ...VALID_CONFIG, expectedStatuses: undefined });
    expect(config.expectedStatuses).toEqual({});
  });

  it("rejects a non-object root", () => {
    expect(() => parsePerfConfig("nope")).toThrow(PerfConfigError);
  });

  it("rejects a missing server section", () => {
    expect(() => parsePerfConfig({ ...VALID_CONFIG, server: undefined })).toThrow(
      /server section is required/,
    );
  });

  it("rejects an invalid port", () => {
    expect(() =>
      parsePerfConfig({ ...VALID_CONFIG, server: { ...VALID_CONFIG.server, port: 0 } }),
    ).toThrow(/server\.port/);
    expect(() =>
      parsePerfConfig({ ...VALID_CONFIG, server: { ...VALID_CONFIG.server, port: "x" } }),
    ).toThrow(/server\.port/);
  });

  it("rejects an invalid threshold toggle", () => {
    expect(() =>
      parsePerfConfig({
        ...VALID_CONFIG,
        thresholds: { ...VALID_CONFIG.thresholds, status5xx: "explode" },
      }),
    ).toThrow(/status5xx/);
  });

  it("rejects invalid count thresholds", () => {
    expect(() =>
      parsePerfConfig({
        ...VALID_CONFIG,
        thresholds: { ...VALID_CONFIG.thresholds, failedRequests: { warn: 1 } },
      }),
    ).toThrow(/failedRequests\.fail/);
  });

  it("rejects invalid expected-status counts", () => {
    expect(() =>
      parsePerfConfig({ ...VALID_CONFIG, expectedStatuses: { C: { "401": 0 } } }),
    ).toThrow(/expectedStatuses\.C\.401/);
  });
});

describe("applyEnvOverrides", () => {
  const config = parsePerfConfig(VALID_CONFIG);

  it("leaves the config untouched without env vars", () => {
    expect(applyEnvOverrides(config, {}).server.port).toBe(3311);
  });

  it("applies PERF_PORT and PERF_START_TIMEOUT_MS", () => {
    const overridden = applyEnvOverrides(config, {
      PERF_PORT: "4400",
      PERF_START_TIMEOUT_MS: "5000",
    });
    expect(overridden.server.port).toBe(4400);
    expect(overridden.server.startTimeoutMs).toBe(5000);
  });

  it("rejects an invalid PERF_PORT", () => {
    expect(() => applyEnvOverrides(config, { PERF_PORT: "not-a-port" })).toThrow(PerfConfigError);
    expect(() => applyEnvOverrides(config, { PERF_PORT: "99999" })).toThrow(PerfConfigError);
  });

  it("rejects an invalid PERF_START_TIMEOUT_MS", () => {
    expect(() => applyEnvOverrides(config, { PERF_START_TIMEOUT_MS: "-1" })).toThrow(
      PerfConfigError,
    );
  });
});

describe("loadPerfConfig", () => {
  it("loads the real repository perf.config.json", () => {
    const perfDir = resolve(import.meta.dirname, "..", "..", "..", "performance");
    const config = loadPerfConfig(perfDir);
    expect(config.server.port).toBe(3311);
    expect(config.scenarios.default).toContain("A");
  });
});
