import type { PerfConfig } from "./config.ts";
import type { Baseline, ComparisonFinding, ScenarioComparison, ScenarioSummary } from "./types.ts";

function percentIncrease(baselineValue: number, currentValue: number): number {
  if (baselineValue <= 0) return currentValue > 0 ? Number.POSITIVE_INFINITY : 0;
  return ((currentValue - baselineValue) / baselineValue) * 100;
}

function countUnexpected4xx(
  config: PerfConfig,
  scenarioKey: string,
  current: ScenarioSummary,
): number {
  const expected = config.expectedStatuses[scenarioKey] ?? {};
  let unexpected = 0;
  for (const [status, count] of Object.entries(current.statusCounts)) {
    const statusCode = Number.parseInt(status, 10);
    if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode >= 500) continue;
    const expectedCount = expected[status] ?? 0;
    if (count > expectedCount) {
      unexpected += count - expectedCount;
    }
  }
  return unexpected;
}

function compareWorkerRequests(
  config: PerfConfig,
  baseline: Baseline,
  current: ScenarioSummary,
): ComparisonFinding[] {
  const findings: ComparisonFinding[] = [];
  const base = baseline.metrics.workerRequests;
  const currentCount = current.metrics.workerRequests;
  const delta = currentCount - base;
  if (delta === 0) return findings;
  if (delta < 0) {
    findings.push({
      level: "info",
      rule: "worker-requests-decreased",
      message: `Worker requests decreased from ${base} to ${currentCount} (${delta})`,
      baselineValue: base,
      currentValue: currentCount,
    });
    return findings;
  }
  const percent = percentIncrease(base, currentCount);
  const thresholds = config.thresholds.workerRequests;
  const isFail = delta >= thresholds.failAbsolute || percent >= thresholds.failPercent;
  const isWarn = delta >= thresholds.warnAbsolute || percent >= thresholds.warnPercent;
  const level = isFail ? "fail" : isWarn ? "warn" : "info";
  const percentText = Number.isFinite(percent) ? `+${percent.toFixed(0)}%` : "new";
  findings.push({
    level,
    rule: "worker-requests-increased",
    message: `Worker request count increased from ${base} to ${currentCount} (+${delta}, ${percentText})`,
    baselineValue: base,
    currentValue: currentCount,
  });
  return findings;
}

function compareRequestKeys(
  config: PerfConfig,
  baseline: Baseline,
  current: ScenarioSummary,
): ComparisonFinding[] {
  const findings: ComparisonFinding[] = [];
  if (config.thresholds.requestKeyIncrease === "off") return findings;
  const allKeys = new Set([
    ...Object.keys(baseline.requestKeys),
    ...Object.keys(current.requestKeys),
  ]);
  for (const key of allKeys) {
    const base = baseline.requestKeys[key] ?? 0;
    const currentCount = current.requestKeys[key] ?? 0;
    if (currentCount > base) {
      const prefix = base === 0 ? "New request" : "Request count increased";
      const suffix = base === 0 ? "" : ` (${base} -> ${currentCount})`;
      findings.push({
        level: "warn",
        rule: base === 0 ? "new-request-key" : "request-key-increased",
        message: `${prefix}: ${key}${suffix}`,
        baselineValue: base,
        currentValue: currentCount,
      });
    } else if (currentCount < base) {
      findings.push({
        level: "info",
        rule: "request-key-decreased",
        message: `Request count decreased: ${key} (${base} -> ${currentCount})`,
        baselineValue: base,
        currentValue: currentCount,
      });
    }
  }
  return findings;
}

function compareDuplicates(
  config: PerfConfig,
  baseline: Baseline,
  current: ScenarioSummary,
): ComparisonFinding[] {
  const findings: ComparisonFinding[] = [];
  if (config.thresholds.newDuplicateKey === "off") return findings;
  const allKeys = new Set([
    ...Object.keys(baseline.duplicateKeys),
    ...Object.keys(current.duplicateKeys),
  ]);
  for (const key of allKeys) {
    const base = baseline.duplicateKeys[key] ?? 0;
    const currentCount = current.duplicateKeys[key] ?? 0;
    if (currentCount === 0 || currentCount <= base) continue;
    const rule = base === 0 ? "new-duplicate-key" : "duplicate-key-increased";
    const prefix = base === 0 ? "New duplicate request" : "Duplicate count increased";
    const suffix = base === 0 ? "" : ` (${base} -> ${currentCount})`;
    findings.push({
      level: "warn",
      rule,
      message: `${prefix}: ${key} x${currentCount}${suffix}`,
      baselineValue: base === 0 ? null : base,
      currentValue: currentCount,
    });
  }
  return findings;
}

function compareHealth(
  config: PerfConfig,
  scenarioKey: string,
  current: ScenarioSummary,
): ComparisonFinding[] {
  const findings: ComparisonFinding[] = [];
  const metrics = current.metrics;

  if (metrics.status5xx > 0) {
    const severity = config.thresholds.status5xx;
    if (severity !== "off") {
      findings.push({
        level: severity === "fail" ? "fail" : "warn",
        rule: "server-errors",
        message: `${metrics.status5xx} server error (5xx) response(s) observed`,
        baselineValue: null,
        currentValue: metrics.status5xx,
      });
    }
  }

  const failed = metrics.failedRequests;
  if (failed >= config.thresholds.failedRequests.fail) {
    findings.push({
      level: "fail",
      rule: "failed-requests",
      message: `${failed} request(s) failed at the network level`,
      baselineValue: null,
      currentValue: failed,
    });
  } else if (failed >= config.thresholds.failedRequests.warn) {
    findings.push({
      level: "warn",
      rule: "failed-requests",
      message: `${failed} request(s) failed at the network level`,
      baselineValue: null,
      currentValue: failed,
    });
  }

  const unexpected4xx = countUnexpected4xx(config, scenarioKey, current);
  if (unexpected4xx >= config.thresholds.unexpected4xx.fail) {
    findings.push({
      level: "fail",
      rule: "unexpected-4xx",
      message: `${unexpected4xx} unexpected 4xx response(s) beyond the scenario allowance`,
      baselineValue: null,
      currentValue: unexpected4xx,
    });
  } else if (unexpected4xx >= config.thresholds.unexpected4xx.warn) {
    findings.push({
      level: "warn",
      rule: "unexpected-4xx",
      message: `${unexpected4xx} unexpected 4xx response(s) beyond the scenario allowance`,
      baselineValue: null,
      currentValue: unexpected4xx,
    });
  }

  return findings;
}

function compareDuration(
  config: PerfConfig,
  baseline: Baseline,
  current: ScenarioSummary,
): ComparisonFinding[] {
  const findings: ComparisonFinding[] = [];
  const base = baseline.metrics.durationMs;
  const currentDuration = current.metrics.durationMs;
  const delta = currentDuration - base;
  if (delta <= 0) return findings;
  const percent = percentIncrease(base, currentDuration);
  if (
    percent >= config.thresholds.durationPercentWarn &&
    delta >= config.thresholds.durationAbsoluteFloorMs
  ) {
    findings.push({
      level: "warn",
      rule: "duration-increased",
      message: `Scenario duration increased from ${base} ms to ${currentDuration} ms (+${percent.toFixed(0)}%)`,
      baselineValue: base,
      currentValue: currentDuration,
    });
  }
  return findings;
}

export function compareSummaries(
  config: PerfConfig,
  scenarioKey: string,
  baseline: Baseline | null,
  current: ScenarioSummary,
): ScenarioComparison {
  if (baseline === null) {
    return {
      scenario: current.scenario,
      verdict: "unbaselined",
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
    };
  }

  const findings: ComparisonFinding[] = [
    ...compareWorkerRequests(config, baseline, current),
    ...compareRequestKeys(config, baseline, current),
    ...compareDuplicates(config, baseline, current),
    ...compareHealth(config, scenarioKey, current),
    ...compareDuration(config, baseline, current),
  ];

  const verdict = findings.some((finding) => finding.level === "fail")
    ? "fail"
    : findings.some((finding) => finding.level === "warn")
      ? "warn"
      : "pass";

  return {
    scenario: current.scenario,
    verdict,
    hasBaseline: true,
    baselineRecordedAt: baseline.recordedAt,
    baselineWorkerRequests: baseline.metrics.workerRequests,
    baselineDurationMs: baseline.metrics.durationMs,
    findings,
  };
}
