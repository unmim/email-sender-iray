import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BaselineError,
  BaselineVersionError,
  readBaseline,
  writeBaseline,
  writeReportText,
  writeRunSummary,
  writeScenarioResult,
} from "../../../performance/lib/fs-store.ts";
import type { Baseline, ScenarioResult } from "../../../performance/lib/types.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "esiray-perf-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeBaseline(scenario: string): Baseline {
  return {
    schemaVersion: 1,
    scenario,
    recordedAt: "2026-10-07T00:00:00.000Z",
    mode: "managed-prod",
    baseURL: "http://localhost:3311",
    metrics: {
      requests: 10,
      workerRequests: 6,
      documentRequests: 1,
      rscRequests: 5,
      actionRequests: 0,
      authRequests: 0,
      apiRequests: 0,
      assetRequests: 4,
      externalRequests: 0,
      fetchRequests: 0,
      failedRequests: 0,
      status4xx: 0,
      status5xx: 0,
      duplicates: 0,
      transferBytes: 1000,
      durationMs: 5000,
      domContentLoadedMs: 400,
      loadMs: 700,
      fcpMs: 300,
    },
    requestKeys: { "GET /": 1 },
    duplicateKeys: {},
    serverTiming: {},
    statusCounts: { "200": 6 },
  };
}

describe("baseline storage", () => {
  it("returns null when no baseline file exists", () => {
    const dir = makeTempDir();
    expect(readBaseline(dir, "A-landing")).toBeNull();
  });

  it("round-trips a baseline through write and read", () => {
    const dir = makeTempDir();
    const baseline = makeBaseline("A-landing");
    writeBaseline(dir, baseline);
    expect(readBaseline(dir, "A-landing")).toEqual(baseline);
  });

  it("rejects a baseline with a mismatched schema version", () => {
    const dir = makeTempDir();
    writeBaseline(dir, makeBaseline("A-landing"));
    const path = join(dir, "A-landing.json");
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    raw.schemaVersion = 99;
    writeFileSync(path, JSON.stringify(raw));
    expect(() => readBaseline(dir, "A-landing")).toThrow(BaselineVersionError);
  });

  it("rejects a malformed baseline file", () => {
    const dir = makeTempDir();
    writeBaseline(dir, makeBaseline("A-landing"));
    const path = join(dir, "A-landing.json");
    writeFileSync(path, "{ not json");
    expect(() => readBaseline(dir, "A-landing")).toThrow(BaselineError);
  });
});

describe("result storage", () => {
  it("writes a scenario result and a run summary", () => {
    const dir = makeTempDir();
    const result: ScenarioResult = {
      summary: makeBaseline("A-landing"),
      requests: [],
      comparison: null,
    };
    writeScenarioResult(dir, result);
    expect(existsSync(join(dir, "A-landing.json"))).toBe(true);

    writeRunSummary(dir, {
      schemaVersion: 1,
      startedAt: "2026-10-07T00:00:00.000Z",
      finishedAt: "2026-10-07T00:01:00.000Z",
      mode: "managed-prod",
      baseURL: "http://localhost:3311",
      overall: "pass",
      scenarios: [
        { scenario: "A-landing", verdict: "pass", findingsWarn: 0, findingsFail: 0, error: null },
      ],
      skipped: [],
    });
    expect(existsSync(join(dir, "summary.json"))).toBe(true);
  });

  it("writes the human-readable report", () => {
    const dir = makeTempDir();
    writeReportText(dir, "report body");
    expect(readFileSync(join(dir, "report.txt"), "utf8")).toBe("report body");
  });
});
