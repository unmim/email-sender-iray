import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
  type Request,
  type Response,
} from "@playwright/test";
import { categorizeRequest, normalizeUrl } from "./categorize.ts";
import { createClientIpAllocator } from "./client-ip.ts";
import { aggregateRequests, buildScenarioSummary } from "./summarize.ts";
import type { PerfTimingSnapshot, RequestRecord, ScenarioSummary } from "./types.ts";

export class ScenarioError extends Error {}

const NETWORK_IDLE_TIMEOUT_MS = 8000;
const STEP_TIMEOUT_MS = 20000;
const VIEWPORT = { width: 1280, height: 720 } as const;

/**
 * One client address per measured scenario.
 *
 * The sign-up guard allows 5 sign-ups per client IP per 10 minutes, and every
 * scenario runs in its own browser context against a local server that sends no
 * client-IP header — so without this the scenarios that sign up would share one
 * bucket and a second run inside the same window would be blocked with a `429`
 * for the wrong reason.
 */
const nextClientIp = createClientIpAllocator();

export interface ScenarioContext {
  page: Page;
  baseURL: string;
  settle(): Promise<void>;
  clickNav(selector: string): Promise<void>;
  goto(path: string): Promise<void>;
  waitForDashboard(): Promise<void>;
}

interface CaptureState {
  records: RequestRecord[];
  recordByRequest: Map<Request, RequestRecord>;
  nextId: number;
  baseOrigin: string;
}

function attachCapture(context: BrowserContext, page: Page, state: CaptureState): void {
  context.on("request", (request: Request) => {
    const normalized = normalizeUrl(request.url(), state.baseOrigin);
    if (normalized === null) return;
    const record: RequestRecord = {
      id: state.nextId++,
      method: request.method(),
      url: request.url(),
      path: normalized.path,
      queryNames: normalized.queryNames,
      category: categorizeRequest(
        normalized,
        state.baseOrigin,
        request.method(),
        request.resourceType(),
      ),
      resourceType: request.resourceType(),
      status: null,
      failed: false,
      failureText: null,
      contentLength: -1,
      responseEndMs: null,
    };
    state.records.push(record);
    state.recordByRequest.set(request, record);
  });

  page.on("response", (response: Response) => {
    const record = state.recordByRequest.get(response.request());
    if (!record) return;
    record.status = response.status();
    const length = response.headers()["content-length"];
    if (length !== undefined) {
      const parsed = Number.parseInt(length, 10);
      if (Number.isInteger(parsed)) record.contentLength = parsed;
    }
  });

  page.on("requestfinished", (request: Request) => {
    const record = state.recordByRequest.get(request);
    if (!record || record.responseEndMs !== null) return;
    try {
      const timing = request.timing();
      if (timing.startTime >= 0 && timing.responseEnd >= 0) {
        record.responseEndMs = timing.responseEnd - timing.startTime;
      }
    } catch {
      // timing not available for this request
    }
  });

  page.on("requestfailed", (request: Request) => {
    const record = state.recordByRequest.get(request);
    if (!record) return;
    const errorText = request.failure()?.errorText ?? "request failed";
    if (errorText === "net::ERR_ABORTED") return;
    record.failed = true;
    record.failureText = errorText;
  });
}

async function captureTimings(page: Page): Promise<PerfTimingSnapshot> {
  try {
    return await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as
        PerformanceNavigationTiming | undefined;
      const paint = performance
        .getEntriesByType("paint")
        .find((entry) => entry.name === "first-contentful-paint");
      return {
        domContentLoadedMs:
          nav && nav.domContentLoadedEventEnd > 0 ? nav.domContentLoadedEventEnd : null,
        loadMs: nav && nav.loadEventEnd > 0 ? nav.loadEventEnd : null,
        fcpMs: paint && paint.startTime > 0 ? paint.startTime : null,
      };
    });
  } catch {
    return { domContentLoadedMs: null, loadMs: null, fcpMs: null };
  }
}

export interface RunScenarioParams {
  browser: Browser;
  scenarioKey: string;
  scenarioName: string;
  baseURL: string;
  settleMs: number;
  timeoutMs: number;
  mode: "managed-prod" | "external";
  admin: { email: string; password: string } | null;
  run: (ctx: ScenarioContext, admin: { email: string; password: string } | null) => Promise<void>;
}

export interface CapturedScenario {
  summary: ScenarioSummary;
  requests: RequestRecord[];
}

export async function runScenario(params: RunScenarioParams): Promise<CapturedScenario> {
  const origin = new URL(params.baseURL).origin;
  const context = await params.browser.newContext({
    viewport: VIEWPORT,
    extraHTTPHeaders: { "x-forwarded-for": nextClientIp() },
  });
  const page = await context.newPage();
  const state: CaptureState = {
    records: [],
    recordByRequest: new Map(),
    nextId: 1,
    baseOrigin: origin,
  };
  attachCapture(context, page, state);

  const settle = async (): Promise<void> => {
    await page
      .waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS })
      .catch(() => undefined);
    await page.waitForTimeout(params.settleMs);
  };

  const ctx: ScenarioContext = {
    page,
    baseURL: params.baseURL,
    settle,
    goto: async (path) => {
      await page
        .goto(`${params.baseURL}${path}`, { waitUntil: "networkidle", timeout: STEP_TIMEOUT_MS })
        .catch(() => undefined);
      await settle();
    },
    clickNav: async (selector) => {
      await page.click(selector, { timeout: STEP_TIMEOUT_MS });
      await settle();
    },
    waitForDashboard: async () => {
      await page.waitForURL("**/dashboard", { timeout: STEP_TIMEOUT_MS }).catch(() => {
        throw new ScenarioError(
          `navigation to dashboard did not happen (current URL: ${page.url()})`,
        );
      });
      await settle();
    },
  };

  const startedAt = Date.now();
  let failure: unknown = null;
  let timing: PerfTimingSnapshot = { domContentLoadedMs: null, loadMs: null, fcpMs: null };
  try {
    await Promise.race([
      params.run(ctx, params.admin),
      new Promise<never>((_, reject) => {
        setTimeout(
          () =>
            reject(
              new ScenarioError(`scenario ${params.scenarioName} exceeded ${params.timeoutMs} ms`),
            ),
          params.timeoutMs,
        );
      }),
    ]);
  } catch (error) {
    failure = error;
  }
  timing = await captureTimings(page).catch(() => timing);
  await context.close().catch(() => undefined);
  if (failure !== null) {
    throw failure instanceof Error ? failure : new ScenarioError(String(failure));
  }
  const durationMs = Date.now() - startedAt;
  const aggregate = aggregateRequests(state.records);
  const summary = buildScenarioSummary({
    scenario: params.scenarioName,
    mode: params.mode,
    baseURL: params.baseURL,
    recordedAt: new Date().toISOString(),
    durationMs,
    timing,
    aggregate,
  });
  return { summary, requests: state.records };
}

export async function launchBrowser(): Promise<Browser> {
  return chromium.launch();
}
