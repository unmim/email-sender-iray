export const SCHEMA_VERSION = 1 as const;

export type RequestCategory =
  "document" | "rsc" | "action" | "auth-api" | "api" | "asset" | "fetch" | "external";

export const WORKER_CATEGORIES: readonly RequestCategory[] = [
  "document",
  "rsc",
  "action",
  "auth-api",
  "api",
  "fetch",
];

export interface RequestRecord {
  id: number;
  method: string;
  url: string;
  path: string;
  queryNames: string[];
  category: RequestCategory;
  resourceType: string;
  status: number | null;
  failed: boolean;
  failureText: string | null;
  contentLength: number;
  responseEndMs: number | null;
}

export interface ScenarioMetrics {
  requests: number;
  workerRequests: number;
  documentRequests: number;
  rscRequests: number;
  actionRequests: number;
  authRequests: number;
  apiRequests: number;
  assetRequests: number;
  externalRequests: number;
  fetchRequests: number;
  failedRequests: number;
  status4xx: number;
  status5xx: number;
  duplicates: number;
  transferBytes: number;
  durationMs: number;
  domContentLoadedMs: number | null;
  loadMs: number | null;
  fcpMs: number | null;
}

export interface ServerTimingEntry {
  count: number;
  medianMs: number | null;
}

export interface ScenarioSummary {
  schemaVersion: typeof SCHEMA_VERSION;
  scenario: string;
  recordedAt: string;
  mode: "managed-prod" | "external";
  baseURL: string;
  metrics: ScenarioMetrics;
  requestKeys: Record<string, number>;
  duplicateKeys: Record<string, number>;
  serverTiming: Record<string, ServerTimingEntry>;
  statusCounts: Record<string, number>;
}

export type Baseline = ScenarioSummary;

export type Verdict = "pass" | "warn" | "fail" | "unbaselined";

export type FindingLevel = "info" | "warn" | "fail";

export interface ComparisonFinding {
  level: FindingLevel;
  rule: string;
  message: string;
  baselineValue: number | null;
  currentValue: number | null;
}

export interface ScenarioComparison {
  scenario: string;
  verdict: Verdict;
  hasBaseline: boolean;
  baselineRecordedAt: string | null;
  baselineWorkerRequests: number | null;
  baselineDurationMs: number | null;
  findings: ComparisonFinding[];
}

export interface ScenarioResult {
  summary: ScenarioSummary;
  requests: RequestRecord[];
  comparison: ScenarioComparison | null;
}

export interface RunSummaryEntry {
  scenario: string;
  verdict: Verdict | "error";
  findingsWarn: number;
  findingsFail: number;
  error: string | null;
}

export interface RunSummaryFile {
  schemaVersion: typeof SCHEMA_VERSION;
  startedAt: string;
  finishedAt: string;
  mode: "managed-prod" | "external";
  baseURL: string;
  overall: "pass" | "warn" | "fail" | "error";
  scenarios: RunSummaryEntry[];
  skipped: string[];
}

export interface PerfTimingSnapshot {
  domContentLoadedMs: number | null;
  loadMs: number | null;
  fcpMs: number | null;
}
