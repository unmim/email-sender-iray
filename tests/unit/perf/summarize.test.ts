import { describe, expect, it } from "vitest";
import { aggregateRequests, buildScenarioSummary } from "../../../performance/lib/summarize.ts";
import type { RequestRecord } from "../../../performance/lib/types.ts";

let nextId = 1;

function record(overrides: Partial<RequestRecord>): RequestRecord {
  return {
    id: nextId++,
    method: "GET",
    url: "http://localhost:3311/",
    path: "/",
    queryNames: [],
    category: "document",
    resourceType: "document",
    status: 200,
    failed: false,
    failureText: null,
    contentLength: -1,
    responseEndMs: null,
    ...overrides,
  };
}

describe("aggregateRequests", () => {
  it("counts categories, worker requests and totals", () => {
    const aggregate = aggregateRequests([
      record({ category: "document", path: "/" }),
      record({
        category: "rsc",
        path: "/pricing",
        queryNames: ["_rsc"],
        resourceType: "fetch",
        responseEndMs: 40,
      }),
      record({ category: "auth-api", path: "/api/auth/get-session", resourceType: "fetch" }),
      record({
        category: "asset",
        path: "/_next/static/app.js",
        resourceType: "script",
        contentLength: 1000,
      }),
      record({
        category: "external",
        path: "https://cdn.example.com/lib.js",
        resourceType: "script",
        status: 200,
      }),
    ]);
    expect(aggregate.requests).toBe(5);
    expect(aggregate.workerRequests).toBe(3);
    expect(aggregate.documentRequests).toBe(1);
    expect(aggregate.rscRequests).toBe(1);
    expect(aggregate.authRequests).toBe(1);
    expect(aggregate.assetRequests).toBe(1);
    expect(aggregate.externalRequests).toBe(1);
    expect(aggregate.transferBytes).toBe(1000);
    expect(aggregate.requestKeys).toEqual({
      "GET /": 1,
      "GET /pricing?_rsc": 1,
      "GET /api/auth/get-session": 1,
    });
  });

  it("detects duplicate worker request keys", () => {
    const aggregate = aggregateRequests([
      record({ category: "auth-api", path: "/api/auth/get-session", resourceType: "fetch" }),
      record({ category: "auth-api", path: "/api/auth/get-session", resourceType: "fetch" }),
      record({ category: "rsc", path: "/dashboard", queryNames: ["_rsc"], resourceType: "fetch" }),
      record({ category: "rsc", path: "/dashboard", queryNames: ["_rsc"], resourceType: "fetch" }),
      record({ category: "rsc", path: "/dashboard", queryNames: ["_rsc"], resourceType: "fetch" }),
    ]);
    expect(aggregate.duplicates).toBe(3);
    expect(aggregate.duplicateKeys).toEqual({
      "GET /api/auth/get-session": 2,
      "GET /dashboard?_rsc": 3,
    });
  });

  it("does not flag duplicated assets or external requests as duplicates", () => {
    const aggregate = aggregateRequests([
      record({ category: "asset", path: "/_next/static/app.js", resourceType: "script" }),
      record({ category: "asset", path: "/_next/static/app.js", resourceType: "script" }),
      record({
        category: "external",
        path: "https://cdn.example.com/lib.js",
        resourceType: "script",
      }),
      record({
        category: "external",
        path: "https://cdn.example.com/lib.js",
        resourceType: "script",
      }),
    ]);
    expect(aggregate.duplicates).toBe(0);
    expect(aggregate.duplicateKeys).toEqual({});
  });

  it("tracks failures and status code counts for same-origin requests only", () => {
    const aggregate = aggregateRequests([
      record({ category: "document", path: "/" }),
      record({
        category: "api",
        path: "/api/v1/send",
        method: "POST",
        status: 401,
        resourceType: "fetch",
      }),
      record({
        category: "rsc",
        path: "/dashboard",
        queryNames: ["_rsc"],
        resourceType: "fetch",
        failed: true,
        status: null,
        failureText: "net::ERR_CONNECTION_REFUSED",
      }),
      record({
        category: "external",
        path: "https://cdn.example.com/lib.js",
        resourceType: "script",
        status: 500,
      }),
    ]);
    expect(aggregate.failedRequests).toBe(1);
    expect(aggregate.status4xx).toBe(1);
    expect(aggregate.status5xx).toBe(0);
    expect(aggregate.statusCounts).toEqual({ "200": 1, "401": 1 });
  });

  it("computes median response timings per request key", () => {
    const aggregate = aggregateRequests([
      record({
        category: "rsc",
        path: "/pricing",
        queryNames: ["_rsc"],
        resourceType: "fetch",
        responseEndMs: 100,
      }),
      record({
        category: "rsc",
        path: "/pricing",
        queryNames: ["_rsc"],
        resourceType: "fetch",
        responseEndMs: 300,
      }),
      record({
        category: "rsc",
        path: "/pricing",
        queryNames: ["_rsc"],
        resourceType: "fetch",
        responseEndMs: 500,
      }),
      record({
        category: "rsc",
        path: "/contact",
        queryNames: ["_rsc"],
        resourceType: "fetch",
        responseEndMs: 50,
      }),
      record({
        category: "rsc",
        path: "/docs",
        queryNames: ["_rsc"],
        resourceType: "fetch",
        responseEndMs: null,
      }),
    ]);
    expect(aggregate.serverTiming["GET /pricing?_rsc"]).toEqual({ count: 3, medianMs: 300 });
    expect(aggregate.serverTiming["GET /contact?_rsc"]).toEqual({ count: 1, medianMs: 50 });
    expect(aggregate.serverTiming["GET /docs?_rsc"]).toBeUndefined();
  });
});

describe("buildScenarioSummary", () => {
  it("merges aggregate metrics with scenario timing metadata", () => {
    const aggregate = aggregateRequests([record({ category: "document", path: "/" })]);
    const summary = buildScenarioSummary({
      scenario: "A-landing",
      mode: "managed-prod",
      baseURL: "http://localhost:3311",
      recordedAt: "2026-10-07T00:00:00.000Z",
      durationMs: 4200,
      timing: { domContentLoadedMs: 310, loadMs: 500, fcpMs: 250 },
      aggregate,
    });
    expect(summary.schemaVersion).toBe(1);
    expect(summary.scenario).toBe("A-landing");
    expect(summary.metrics.durationMs).toBe(4200);
    expect(summary.metrics.domContentLoadedMs).toBe(310);
    expect(summary.metrics.fcpMs).toBe(250);
    expect(summary.requestKeys["GET /"]).toBe(1);
  });
});
