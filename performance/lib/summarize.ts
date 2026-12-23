import type {
  PerfTimingSnapshot,
  RequestRecord,
  ScenarioSummary,
  ServerTimingEntry,
} from "./types.ts";
import { SCHEMA_VERSION } from "./types.ts";
import { isWorkerCategory, requestKey } from "./categorize.ts";

export interface RequestAggregate {
  requestKeys: Record<string, number>;
  duplicateKeys: Record<string, number>;
  serverTiming: Record<string, ServerTimingEntry>;
  statusCounts: Record<string, number>;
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
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle] ?? null;
  }
  const left = sorted[middle - 1];
  const right = sorted[middle];
  if (left === undefined || right === undefined) return null;
  return (left + right) / 2;
}

export function aggregateRequests(records: RequestRecord[]): RequestAggregate {
  const requestKeys: Record<string, number> = {};
  const duplicateKeys: Record<string, number> = {};
  const serverTiming: Record<string, ServerTimingEntry> = {};
  const statusCounts: Record<string, number> = {};
  const timingValues = new Map<string, number[]>();

  const aggregate: RequestAggregate = {
    requestKeys,
    duplicateKeys,
    serverTiming,
    statusCounts,
    requests: records.length,
    workerRequests: 0,
    documentRequests: 0,
    rscRequests: 0,
    actionRequests: 0,
    authRequests: 0,
    apiRequests: 0,
    assetRequests: 0,
    externalRequests: 0,
    fetchRequests: 0,
    failedRequests: 0,
    status4xx: 0,
    status5xx: 0,
    duplicates: 0,
    transferBytes: 0,
  };

  for (const record of records) {
    if (record.category === "external") {
      aggregate.externalRequests += 1;
      continue;
    }
    switch (record.category) {
      case "document":
        aggregate.documentRequests += 1;
        break;
      case "rsc":
        aggregate.rscRequests += 1;
        break;
      case "action":
        aggregate.actionRequests += 1;
        break;
      case "auth-api":
        aggregate.authRequests += 1;
        break;
      case "api":
        aggregate.apiRequests += 1;
        break;
      case "asset":
        aggregate.assetRequests += 1;
        break;
      case "fetch":
        aggregate.fetchRequests += 1;
        break;
    }
    if (isWorkerCategory(record.category)) {
      aggregate.workerRequests += 1;
      const key = requestKey(record.method, {
        origin: "",
        path: record.path,
        queryNames: record.queryNames,
      });
      requestKeys[key] = (requestKeys[key] ?? 0) + 1;
      if (record.responseEndMs !== null && record.responseEndMs >= 0) {
        const values = timingValues.get(key) ?? [];
        values.push(record.responseEndMs);
        timingValues.set(key, values);
      }
    }
    if (record.failed) {
      aggregate.failedRequests += 1;
    }
    if (record.status !== null) {
      statusCounts[String(record.status)] = (statusCounts[String(record.status)] ?? 0) + 1;
      if (record.status >= 400 && record.status < 500) aggregate.status4xx += 1;
      if (record.status >= 500) aggregate.status5xx += 1;
    }
    if (record.contentLength >= 0) {
      aggregate.transferBytes += record.contentLength;
    }
  }

  for (const [key, count] of Object.entries(requestKeys)) {
    if (count > 1) {
      duplicateKeys[key] = count;
      aggregate.duplicates += count - 1;
    }
  }
  for (const [key, values] of timingValues) {
    serverTiming[key] = { count: values.length, medianMs: median(values) };
  }

  return aggregate;
}

export interface BuildSummaryParams {
  scenario: string;
  mode: "managed-prod" | "external";
  baseURL: string;
  recordedAt: string;
  durationMs: number;
  timing: PerfTimingSnapshot;
  aggregate: RequestAggregate;
}

export function buildScenarioSummary(params: BuildSummaryParams): ScenarioSummary {
  const { aggregate } = params;
  return {
    schemaVersion: SCHEMA_VERSION,
    scenario: params.scenario,
    recordedAt: params.recordedAt,
    mode: params.mode,
    baseURL: params.baseURL,
    metrics: {
      requests: aggregate.requests,
      workerRequests: aggregate.workerRequests,
      documentRequests: aggregate.documentRequests,
      rscRequests: aggregate.rscRequests,
      actionRequests: aggregate.actionRequests,
      authRequests: aggregate.authRequests,
      apiRequests: aggregate.apiRequests,
      assetRequests: aggregate.assetRequests,
      externalRequests: aggregate.externalRequests,
      fetchRequests: aggregate.fetchRequests,
      failedRequests: aggregate.failedRequests,
      status4xx: aggregate.status4xx,
      status5xx: aggregate.status5xx,
      duplicates: aggregate.duplicates,
      transferBytes: aggregate.transferBytes,
      durationMs: params.durationMs,
      domContentLoadedMs: params.timing.domContentLoadedMs,
      loadMs: params.timing.loadMs,
      fcpMs: params.timing.fcpMs,
    },
    requestKeys: aggregate.requestKeys,
    duplicateKeys: aggregate.duplicateKeys,
    serverTiming: aggregate.serverTiming,
    statusCounts: aggregate.statusCounts,
  };
}
