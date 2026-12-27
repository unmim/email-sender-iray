import { describe, expect, it } from "vitest";
import { formatBytes, renderReport } from "../../../performance/lib/report.ts";
import type { ScenarioResult } from "../../../performance/lib/types.ts";

function makeResult(overrides: {
  verdict?: "pass" | "warn" | "fail" | "unbaselined";
  scenario?: string;
}): ScenarioResult {
  const verdict = overrides.verdict ?? "pass";
  return {
    summary: {
      schemaVersion: 1,
      scenario: overrides.scenario ?? "A-landing",
      recordedAt: "2026-10-07T12:00:00.000Z",
      mode: "managed-prod",
      baseURL: "http://localhost:3311",
      metrics: {
        requests: 27,
        workerRequests: 6,
        documentRequests: 1,
        rscRequests: 5,
        actionRequests: 0,
        authRequests: 0,
        apiRequests: 0,
        assetRequests: 21,
        externalRequests: 0,
        fetchRequests: 0,
        failedRequests: 0,
        status4xx: 0,
        status5xx: 0,
        duplicates: 0,
        transferBytes: 612000,
        durationMs: 4200,
        domContentLoadedMs: 410,
        loadMs: 690,
        fcpMs: 320,
      },
      requestKeys: { "GET /": 1 },
      duplicateKeys: {},
      serverTiming: {},
      statusCounts: { "200": 6 },
    },
    requests: [],
    comparison:
      verdict === "unbaselined"
        ? {
            scenario: overrides.scenario ?? "A-landing",
            verdict,
            hasBaseline: false,
            baselineRecordedAt: null,
            baselineWorkerRequests: null,
            baselineDurationMs: null,
            findings: [
              {
                level: "info",
                rule: "no-baseline",
                message:
                  "No baseline recorded for this scenario — run `pnpm perf:update-baseline` to create one",
                baselineValue: null,
                currentValue: null,
              },
            ],
          }
        : {
            scenario: overrides.scenario ?? "A-landing",
            verdict,
            hasBaseline: true,
            baselineRecordedAt: "2026-10-05T13:15:25.000Z",
            baselineWorkerRequests: 6,
            baselineDurationMs: 4000,
            findings:
              verdict === "pass"
                ? []
                : [
                    {
                      level: verdict === "fail" ? "fail" : "warn",
                      rule: "worker-requests-increased",
                      message: "Worker request count increased from 6 to 9 (+3, +50%)",
                      baselineValue: 6,
                      currentValue: 9,
                    },
                  ],
          },
  };
}

describe("formatBytes", () => {
  it("formats byte counts for humans", () => {
    expect(formatBytes(-1)).toBe("n/a");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(612000)).toBe("598 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});

describe("renderReport", () => {
  const baseParams = {
    startedAt: "2026-10-07T12:00:00.000Z",
    finishedAt: "2026-10-07T12:02:00.000Z",
    mode: "managed-prod" as const,
    baseURL: "http://localhost:3311",
    skipped: [],
  };

  it("renders a passing scenario block with counts and baseline comparison", () => {
    const report = renderReport({ ...baseParams, results: [makeResult({ verdict: "pass" })] });
    expect(report).toContain("Scenario: A-landing");
    expect(report).toMatch(/Worker:\s+6\s+\(document 1, rsc 5, action 0, auth 0, api 0, fetch 0\)/);
    expect(report).toContain("Baseline comparison (recorded 2026-10-05T13:15:25.000Z)");
    expect(report).toContain("6 -> 6");
    expect(report).toContain("RESULT: PASS");
    expect(report).not.toContain("REGRESSION");
  });

  it("renders warnings and regressions with the overall FAIL result", () => {
    const report = renderReport({
      ...baseParams,
      results: [
        makeResult({ verdict: "fail" }),
        makeResult({ verdict: "warn", scenario: "B-public-navigation" }),
      ],
    });
    expect(report).toContain("REGRESSION: Worker request count increased from 6 to 9");
    expect(report).toContain("warning: Worker request count increased from 6 to 9");
    expect(report).toContain("RESULT: FAIL");
  });

  it("notes unbaselined scenarios", () => {
    const report = renderReport({
      ...baseParams,
      results: [makeResult({ verdict: "unbaselined" })],
    });
    expect(report).toContain("UNBASELINED");
    expect(report).toContain("no baseline recorded for this scenario yet");
    expect(report).toContain("`pnpm perf:update-baseline`");
  });

  it("lists skipped scenarios when present", () => {
    const report = renderReport({
      ...baseParams,
      results: [],
      skipped: ["F-providers-page (admin credentials unavailable)"],
    });
    expect(report).toContain("Skipped:  F-providers-page (admin credentials unavailable)");
  });
});
