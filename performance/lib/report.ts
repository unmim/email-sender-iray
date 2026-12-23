import type { ScenarioResult } from "./types.ts";

export interface ReportParams {
  startedAt: string;
  finishedAt: string;
  mode: "managed-prod" | "external";
  baseURL: string;
  results: ScenarioResult[];
  skipped: string[];
}

const VERDICT_LABELS: Record<string, string> = {
  pass: "PASS",
  warn: "PASS (with warnings)",
  fail: "FAIL",
  unbaselined: "UNBASELINED",
};

const VERDICT_MARKS: Record<string, string> = {
  pass: "[ok]",
  warn: "[!!]",
  fail: "[XX]",
  unbaselined: "[--]",
};

export function formatBytes(bytes: number): string {
  if (bytes < 0) return "n/a";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMs(value: number | null): string {
  return value === null ? "n/a" : `${value} ms`;
}

function formatLine(label: string, value: string, indent = 4): string {
  return `${" ".repeat(indent)}${label.padEnd(26)}${value}`;
}

function renderScenario(result: ScenarioResult): string {
  const lines: string[] = [];
  const { summary, comparison } = result;
  const verdict = comparison?.verdict ?? "unbaselined";
  const mark = VERDICT_MARKS[verdict] ?? "[--]";
  lines.push(`Scenario: ${summary.scenario}  ${mark}  ${VERDICT_LABELS[verdict] ?? verdict}`);

  const metrics = summary.metrics;
  lines.push("  Requests");
  lines.push(formatLine("Total:", String(metrics.requests)));
  lines.push(
    formatLine(
      "Worker:",
      `${metrics.workerRequests}  (document ${metrics.documentRequests}, rsc ${metrics.rscRequests}, action ${metrics.actionRequests}, auth ${metrics.authRequests}, api ${metrics.apiRequests}, fetch ${metrics.fetchRequests})`,
    ),
  );
  lines.push(formatLine("Assets:", String(metrics.assetRequests)));
  lines.push(formatLine("External:", String(metrics.externalRequests)));
  lines.push(formatLine("Duplicates:", String(metrics.duplicates)));

  lines.push("  Health");
  lines.push(formatLine("Failed requests:", String(metrics.failedRequests)));
  lines.push(formatLine("4xx responses:", String(metrics.status4xx)));
  lines.push(formatLine("5xx responses:", String(metrics.status5xx)));

  lines.push("  Performance");
  lines.push(formatLine("Scenario duration:", formatMs(metrics.durationMs)));
  lines.push(formatLine("DOMContentLoaded:", formatMs(metrics.domContentLoadedMs)));
  lines.push(formatLine("Load event:", formatMs(metrics.loadMs)));
  lines.push(formatLine("First contentful paint:", formatMs(metrics.fcpMs)));
  lines.push(formatLine("Transfer (best effort):", formatBytes(metrics.transferBytes)));

  if (comparison?.hasBaseline) {
    lines.push(
      `  Baseline comparison (recorded ${comparison.baselineRecordedAt ?? "unknown date"})`,
    );
    lines.push(
      formatLine(
        "Worker requests:",
        `${comparison.baselineWorkerRequests ?? "?"} -> ${metrics.workerRequests}`,
      ),
    );
    lines.push(
      formatLine(
        "Duration:",
        `${comparison.baselineDurationMs ?? "?"} -> ${metrics.durationMs} ms`,
      ),
    );
  }

  const findings = comparison?.findings ?? [];
  const notable = findings.filter((finding) => finding.level !== "info");
  if (notable.length > 0) {
    lines.push("  Findings");
    for (const finding of notable) {
      const prefix = finding.level === "fail" ? "REGRESSION" : "warning";
      lines.push(`    - ${prefix}: ${finding.message}`);
    }
  }
  const infos = findings.filter(
    (finding) => finding.level === "info" && finding.rule !== "no-baseline",
  );
  for (const info of infos) {
    lines.push(`    - note: ${info.message}`);
  }
  if (comparison && !comparison.hasBaseline) {
    lines.push(`    - note: no baseline recorded for this scenario yet`);
  }
  return lines.join("\n");
}

export function renderReport(params: ReportParams): string {
  const lines: string[] = [];
  lines.push("ESIray Performance Audit");
  lines.push("========================");
  lines.push(`Mode:     ${params.mode}`);
  lines.push(`Target:   ${params.baseURL}`);
  lines.push(`Started:  ${params.startedAt}`);
  lines.push(`Finished: ${params.finishedAt}`);
  if (params.skipped.length > 0) {
    lines.push(`Skipped:  ${params.skipped.join(", ")}`);
  }
  lines.push("");

  for (const result of params.results) {
    lines.push(renderScenario(result));
    lines.push("");
  }
  const verdicts = params.results.map((result) => result.comparison?.verdict ?? "unbaselined");
  const hasFail = verdicts.includes("fail");
  const hasWarn = verdicts.includes("warn");
  const overall = hasFail ? "FAIL" : hasWarn ? "PASS (with warnings)" : "PASS";
  lines.push(`RESULT: ${overall}`);
  if (
    params.results.every(
      (result) => result.comparison === null || result.comparison.verdict === "unbaselined",
    )
  ) {
    lines.push("(no baselines compared — record one with `pnpm perf:update-baseline`)");
  }
  return lines.join("\n");
}
