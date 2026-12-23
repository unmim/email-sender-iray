import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const RESULTS_DIR = resolve(__dirname, "results");
const BASE_URL = process.env.PERF_BASE_URL || "http://localhost:3000";
const SETTLE_MS = 3000;

function readEnvLocal() {
  const vars = {};
  try {
    const content = readFileSync(resolve(ROOT, ".env.local"), "utf8");
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (match) vars[match[1]] = match[2];
    }
  } catch {
    console.warn("[perf] .env.local not found — admin login scenarios will fail");
  }
  return vars;
}

const ENV = readEnvLocal();

function isAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/favicon.ico" ||
    url.pathname === "/openapi.yaml" ||
    /\.(css|js|woff2?|png|svg|ico|map)$/.test(url.pathname)
  );
}

function categorize(url, request) {
  const origin = new URL(BASE_URL).origin;
  if (url.origin !== origin) return "external";
  if (isAsset(url)) return "asset";
  const path = url.pathname;
  if (path.startsWith("/api/auth/")) return "auth-api";
  if (path.startsWith("/api/")) return "api";
  if (request.method() === "POST") return "action";
  if (request.resourceType() === "document") return "document";
  if (request.resourceType() === "fetch") {
    return url.searchParams.has("_rsc") ? "rsc" : "fetch";
  }
  return request.resourceType();
}

function isWorkerRequest(category) {
  return ["document", "rsc", "action", "auth-api", "api", "fetch"].includes(category);
}

async function newScenario(browser, name) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const requests = [];
  let nextId = 1;

  context.on("request", (request) => {
    let rawUrl;
    try {
      rawUrl = request.url();
    } catch {
      return;
    }
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
    requests.push({
      id: nextId++,
      startedAt: Date.now(),
      method: request.method(),
      url: rawUrl,
      resourceType: request.resourceType(),
      category: categorize(parsed, request),
    });
  });

  page.on("response", (response) => {
    const match = requests.find((r) => r.url === response.url() && !r.status);
    if (match) {
      match.status = response.status();
      match.bytes = Number(response.headers()["content-length"]) || -1;
    }
  });

  const steps = [];
  const mark = (label) => {
    steps.push({ name: label, from: requests.length ? requests[requests.length - 1].id : 0 });
  };
  const done = (label) => {
    const step = steps[steps.length - 1];
    if (step && step.name === label)
      step.to = requests.length ? requests[requests.length - 1].id : step.from;
  };
  const settle = async () => {
    try {
      await page.waitForLoadState("networkidle", { timeout: 8000 });
    } catch {}
    await page.waitForTimeout(SETTLE_MS);
  };

  return { context, page, requests, steps, mark, done, settle, name };
}

function summarize(scenario) {
  const counts = {};
  let workerRequests = 0;
  let duplicateWorkerRequests = 0;
  const seen = new Map();
  const duplicates = [];

  for (const r of scenario.requests) {
    counts[r.category] = (counts[r.category] || 0) + 1;
    if (isWorkerRequest(r.category)) {
      workerRequests++;
      const key = `${r.method} ${new URL(r.url).pathname}${new URL(r.url).search}`;
      if (seen.has(key)) {
        duplicateWorkerRequests++;
        duplicates.push(key);
      }
      seen.set(key, (seen.get(key) || 0) + 1);
    }
  }

  return {
    scenario: scenario.name,
    total: scenario.requests.length,
    workerRequests,
    duplicateWorkerRequests,
    duplicates,
    counts,
  };
}

async function clickLink(page, selector, label, scenario) {
  scenario.mark(label);
  await page.click(selector);
  await scenario.settle();
  scenario.done(label);
}

async function fillLogin(page, email, password) {
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
}

async function fillSignup(page, name, email, password) {
  await page.fill('input[autocomplete="name"]', name);
  await page.fill('input[type="email"]', email);
  const passwords = page.locator('input[type="password"]');
  await passwords.nth(0).fill(password);
  await passwords.nth(1).fill(password);
}

function randomEmail(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}@perf-test.local`;
}

async function scenarioA(browser) {
  const s = await newScenario(browser, "A-landing");
  s.mark("load /");
  await s.page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" }).catch(() => {});
  await s.settle();
  s.done("load /");
  await s.context.close();
  return s;
}

async function scenarioB(browser) {
  const s = await newScenario(browser, "B-public-navigation");
  s.mark("load /");
  await s.page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" }).catch(() => {});
  await s.settle();
  s.done("load /");

  await clickLink(s.page, 'header nav a:has-text("Pricing")', "click Pricing", s);
  await clickLink(s.page, 'header nav a:has-text("Contact")', "click Contact", s);
  await clickLink(s.page, 'header nav a:has-text("Docs")', "click Docs", s);
  await s.context.close();
  return s;
}

async function scenarioC(browser) {
  const s = await newScenario(browser, "C-authentication");
  const email = randomEmail("perf-c");
  const password = "perf-test-pass-123";

  s.mark("load /login");
  await s.page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" }).catch(() => {});
  await s.settle();
  s.done("load /login");

  s.mark("failed login");
  await fillLogin(s.page, email, "wrong-password");
  await s.page.click('button[type="submit"]');
  await s.settle();
  s.done("failed login");

  s.mark("signup (auto-login to dashboard)");
  await s.page.goto(`${BASE_URL}/signup`, { waitUntil: "networkidle" }).catch(() => {});
  await s.page.waitForTimeout(500);
  await fillSignup(s.page, "Perf Tester", email, password);
  await s.page.click('button[type="submit"]');
  await s.page.waitForURL("**/dashboard", { timeout: 15000 }).catch(() => {});
  await s.settle();
  s.done("signup (auto-login to dashboard)");

  s.mark("logout");
  await s.page.click('button[aria-label="Account menu"]');
  await s.page.click('button:has-text("Sign out")');
  await s.page.waitForURL("**/login", { timeout: 15000 }).catch(() => {});
  await s.settle();
  s.done("logout");

  s.mark("login with new account");
  await fillLogin(s.page, email, password);
  await s.page.click('button[type="submit"]');
  await s.page.waitForURL("**/dashboard", { timeout: 15000 }).catch(() => {});
  await s.settle();
  s.done("login with new account");
  await s.context.close();
  return s;
}

async function signUpToDashboard(s) {
  s.mark("signup (auto-login to dashboard)");
  await s.page.goto(`${BASE_URL}/signup`, { waitUntil: "networkidle" }).catch(() => {});
  await s.page.waitForTimeout(500);
  const email = randomEmail("perf-d");
  await fillSignup(s.page, "Perf Tester", email, "perf-test-pass-123");
  await s.page.click('button[type="submit"]');
  await s.page.waitForURL("**/dashboard", { timeout: 15000 }).catch(() => {});
  await s.settle();
  s.done("signup (auto-login to dashboard)");
  return email;
}

async function scenarioD(browser) {
  const s = await newScenario(browser, "D-authenticated-navigation");
  await signUpToDashboard(s);

  await clickLink(s.page, 'aside a:has-text("Delivery History")', "click Delivery History", s);

  s.mark("direct goto /pricing while authed");
  await s.page.goto(`${BASE_URL}/pricing`, { waitUntil: "networkidle" }).catch(() => {});
  await s.settle();
  s.done("direct goto /pricing while authed");

  s.mark("direct goto /dashboard/usage");
  await s.page.goto(`${BASE_URL}/dashboard/usage`, { waitUntil: "networkidle" }).catch(() => {});
  await s.settle();
  s.done("direct goto /dashboard/usage");
  await s.context.close();
  return s;
}

async function scenarioE(browser) {
  const s = await newScenario(browser, "E-compose-load");
  await signUpToDashboard(s);

  s.mark("load compose page");
  await s.page
    .goto(`${BASE_URL}/dashboard/email-messages/compose`, { waitUntil: "networkidle" })
    .catch(() => {});
  await s.settle();
  s.done("load compose page");
  await s.context.close();
  return s;
}

async function scenarioF(browser) {
  const s = await newScenario(browser, "F-providers-page");
  const adminEmail = ENV.ADMIN_EMAIL;
  const adminPassword = ENV.ADMIN_PASSWORD;

  s.mark("login as admin");
  await s.page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" }).catch(() => {});
  await s.settle();
  s.done("login as admin");

  await fillLogin(s.page, adminEmail, adminPassword);
  await s.page.click('button[type="submit"]');
  await s.page.waitForURL("**/dashboard", { timeout: 15000 }).catch(() => {});
  await s.settle();

  s.mark("direct goto /dashboard/email-providers");
  await s.page
    .goto(`${BASE_URL}/dashboard/email-providers`, { waitUntil: "networkidle" })
    .catch(() => {});
  await s.settle();
  s.done("direct goto /dashboard/email-providers");

  s.mark("direct goto /dashboard/sending-domains");
  await s.page
    .goto(`${BASE_URL}/dashboard/sending-domains`, { waitUntil: "networkidle" })
    .catch(() => {});
  await s.settle();
  s.done("direct goto /dashboard/sending-domains");
  await s.context.close();
  return s;
}

async function main() {
  const scenarios =
    process.argv.length > 2 ? process.argv.slice(2) : ["A", "B", "C", "D", "E", "F"];

  const runners = {
    A: scenarioA,
    B: scenarioB,
    C: scenarioC,
    D: scenarioD,
    E: scenarioE,
    F: scenarioF,
  };

  const browser = await chromium.launch();
  mkdirSync(RESULTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const summaries = [];

  for (const key of scenarios) {
    const runner = runners[key];
    if (!runner) {
      console.warn(`[perf] unknown scenario ${key} — skipping`);
      continue;
    }
    process.stdout.write(`[perf] running scenario ${key}... `);
    const scenario = await runner(browser);
    const data = {
      scenario: scenario.name,
      mode: "prod",
      baseURL: BASE_URL,
      recordedAt: new Date().toISOString(),
      steps: scenario.steps,
      requests: scenario.requests,
    };
    writeFileSync(
      resolve(RESULTS_DIR, `${scenario.name}-${stamp}.json`),
      JSON.stringify(data, null, 2),
    );
    const summary = summarize(scenario);
    summaries.push(summary);
    console.log(
      `${summary.total} browser requests, ${summary.workerRequests} worker requests, ` +
        `${summary.duplicateWorkerRequests} duplicates`,
    );
  }

  await browser.close();

  console.log("\n===== PERFORMANCE AUDIT SUMMARY (production mode) =====");
  console.log(
    "Browser requests = everything the browser fetched (assets are FREE static-asset serving on Cloudflare).",
  );
  console.log(
    "Worker requests  = requests that invoke the Worker in production (documents, RSC navigations/prefetches, server actions, API).",
  );
  console.log("");
  for (const s of summaries) {
    console.log(`${s.scenario}`);
    console.log(`  total browser: ${s.total}`);
    console.log(`  worker:        ${s.workerRequests}`);
    console.log(
      `  duplicates:    ${s.duplicateWorkerRequests}${s.duplicates.length ? " -> " + [...new Set(s.duplicates)].join(", ") : ""}`,
    );
    console.log(`  breakdown:     ${JSON.stringify(s.counts)}`);
  }

  writeFileSync(
    resolve(RESULTS_DIR, `summary-${stamp}.json`),
    JSON.stringify({ recordedAt: new Date().toISOString(), baseURL: BASE_URL, summaries }, null, 2),
  );
  console.log(`\n[perf] raw results in tests/perf/results/ (suffix -${stamp})`);
}

main().catch((error) => {
  console.error("[perf] audit failed:", error);
  process.exit(1);
});
