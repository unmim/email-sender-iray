import { describe, expect, it } from "vitest";
import { parsePerfConfig } from "../../../performance/lib/config.ts";
import { compareSummaries } from "../../../performance/lib/compare.ts";
import type { PerfConfig } from "../../../performance/lib/config.ts";
import type { Baseline } from "../../../performance/lib/types.ts";

const CONFIG: PerfConfig = parsePerfConfig({
  server: {
    port: 3311,
    host: "127.0.0.1",
    startTimeoutMs: 120000,
    readinessPath: "/api/auth/ok",
    applyMigrations: true,
    d1DatabaseName: "esiray-db-dev",
  },
  scenarios: { default: ["A"], perScenarioTimeoutMs: 90000, settleMs: 3000 },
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
});

function summary(overrides: {
  workerRequests?: number;
  requestKeys?: Record<string, number>;
  duplicateKeys?: Record<string, number>;
  statusCounts?: Record<string, number>;
  metrics?: Partial<Baseline["metrics"]>;
}): Baseline {
  return {
    schemaVersion: 1,
    scenario: "A-landing",
    recordedAt: "2026-10-07T00:00:00.000Z",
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
      durationMs: 5000,
      domContentLoadedMs: 400,
      loadMs: 700,
      fcpMs: 300,
      ...(overrides.metrics ?? {}),
      ...(overrides.workerRequests !== undefined
        ? { workerRequests: overrides.workerRequests }
        : {}),
    },
    requestKeys: overrides.requestKeys ?? { "GET /": 1, "GET /pricing?_rsc": 1 },
    duplicateKeys: overrides.duplicateKeys ?? {},
    serverTiming: {},
    statusCounts: overrides.statusCounts ?? { "200": 6 },
  };
}

describe("compareSummaries", () => {
  it("returns unbaselined verdict when no baseline exists", () => {
    const comparison = compareSummaries(CONFIG, "A", null, summary({}));
    expect(comparison.verdict).toBe("unbaselined");
    expect(comparison.hasBaseline).toBe(false);
    expect(comparison.findings[0]?.rule).toBe("no-baseline");
  });

  it("passes when current matches baseline", () => {
    const comparison = compareSummaries(CONFIG, "A", summary({}), summary({}));
    expect(comparison.verdict).toBe("pass");
    expect(comparison.findings).toEqual([]);
  });

  it("warns on small worker request increases (+2 absolute)", () => {
    const comparison = compareSummaries(CONFIG, "A", summary({}), summary({ workerRequests: 8 }));
    expect(comparison.verdict).toBe("warn");
    expect(
      comparison.findings.some((f) => f.rule === "worker-requests-increased" && f.level === "warn"),
    ).toBe(true);
  });

  it("fails on large worker request increases (+5 absolute)", () => {
    const comparison = compareSummaries(CONFIG, "A", summary({}), summary({ workerRequests: 11 }));
    expect(comparison.verdict).toBe("fail");
    expect(
      comparison.findings.some((f) => f.rule === "worker-requests-increased" && f.level === "fail"),
    ).toBe(true);
  });

  it("fails on proportional increases even below the absolute floor", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({ workerRequests: 4 }),
      summary({ workerRequests: 8 }),
    );
    expect(comparison.verdict).toBe("fail");
  });

  it("does not fail on a single new request (+1 under warn thresholds)", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({ workerRequests: 20 }),
      summary({ workerRequests: 21 }),
    );
    expect(
      comparison.findings.some((f) => f.rule === "worker-requests-increased" && f.level === "fail"),
    ).toBe(false);
  });

  it("reports a worker request decrease as informational only", () => {
    const comparison = compareSummaries(CONFIG, "A", summary({}), summary({ workerRequests: 4 }));
    expect(comparison.verdict).toBe("pass");
    expect(comparison.findings.some((f) => f.rule === "worker-requests-decreased")).toBe(true);
  });

  it("warns on new and increased request keys", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({ requestKeys: { "GET /": 1 } }),
      summary({ requestKeys: { "GET /": 2, "GET /api/auth/get-session": 1 } }),
    );
    expect(comparison.verdict).toBe("warn");
    expect(
      comparison.findings.some(
        (f) => f.rule === "new-request-key" && f.message.includes("get-session"),
      ),
    ).toBe(true);
    expect(
      comparison.findings.some(
        (f) => f.rule === "request-key-increased" && f.message.includes("GET / (1 -> 2)"),
      ),
    ).toBe(true);
  });

  it("warns on new duplicate keys but not on baseline-known duplicates", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({ duplicateKeys: { "GET /dashboard?_rsc": 2 } }),
      summary({ duplicateKeys: { "GET /dashboard?_rsc": 2, "GET /api/auth/get-session": 3 } }),
    );
    const newDuplicate = comparison.findings.find((f) => f.rule === "new-duplicate-key");
    expect(newDuplicate?.message).toContain("GET /api/auth/get-session x3");
    expect(comparison.findings.some((f) => f.message.includes("dashboard"))).toBe(false);
    expect(comparison.verdict).toBe("warn");
  });

  it("fails when any 5xx response is observed", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({}),
      summary({ statusCounts: { "200": 5, "500": 1 }, metrics: { status5xx: 1 } }),
    );
    expect(comparison.verdict).toBe("fail");
    expect(comparison.findings.some((f) => f.rule === "server-errors")).toBe(true);
  });

  it("honors expected 4xx allowances per scenario (C expects one 401)", () => {
    const withExpected401 = summary({
      statusCounts: { "200": 19, "401": 1 },
      metrics: { status4xx: 1 },
    });
    const passing = compareSummaries(
      CONFIG,
      "C",
      summary({ statusCounts: { "200": 19, "401": 1 }, metrics: { status4xx: 1 } }),
      withExpected401,
    );
    expect(passing.verdict).toBe("pass");

    const withSecond401 = summary({
      statusCounts: { "200": 18, "401": 2 },
      metrics: { status4xx: 2 },
    });
    const warning = compareSummaries(CONFIG, "C", withExpected401, withSecond401);
    expect(warning.verdict).toBe("warn");
    expect(warning.findings.some((f) => f.rule === "unexpected-4xx")).toBe(true);
  });

  it("warns on unexpected 4xx even without an allowance", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({}),
      summary({ statusCounts: { "200": 5, "404": 1 }, metrics: { status4xx: 1 } }),
    );
    expect(comparison.verdict).toBe("warn");
  });

  it("fails on 3 or more unexpected 4xx responses", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({}),
      summary({ statusCounts: { "200": 3, "404": 3 }, metrics: { status4xx: 3 } }),
    );
    expect(comparison.verdict).toBe("fail");
  });

  it("warns on network-level failed requests", () => {
    const comparison = compareSummaries(
      CONFIG,
      "A",
      summary({}),
      summary({ metrics: { failedRequests: 1 } }),
    );
    expect(comparison.verdict).toBe("warn");
    expect(comparison.findings.some((f) => f.rule === "failed-requests")).toBe(true);
  });

  it("warns on duration increases only above both percent and absolute floors", () => {
    const smallJump = compareSummaries(
      CONFIG,
      "A",
      summary({}),
      summary({ metrics: { durationMs: 5500 } }),
    );
    expect(smallJump.findings.some((f) => f.rule === "duration-increased")).toBe(false);

    const bigJump = compareSummaries(
      CONFIG,
      "A",
      summary({}),
      summary({ metrics: { durationMs: 9000 } }),
    );
    expect(
      bigJump.findings.some((f) => f.rule === "duration-increased" && f.level === "warn"),
    ).toBe(true);
  });

  it("passes when key rules are disabled via config", () => {
    const offConfig: PerfConfig = {
      ...CONFIG,
      thresholds: {
        ...CONFIG.thresholds,
        requestKeyIncrease: "off",
        newDuplicateKey: "off",
        workerRequests: {
          warnAbsolute: 999,
          warnPercent: 100,
          failAbsolute: 999,
          failPercent: 100,
        },
      },
    };
    const comparison = compareSummaries(
      offConfig,
      "A",
      summary({ requestKeys: { "GET /": 1 }, duplicateKeys: {} }),
      summary({ requestKeys: { "GET /": 2, "GET /new": 1 }, duplicateKeys: { "GET /": 2 } }),
    );
    expect(comparison.verdict).toBe("pass");
  });
});
