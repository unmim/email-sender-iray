#!/usr/bin/env node
/**
 * Local release preflight — read-only checks of repository configuration and the
 * local environment.
 *
 * Everything here is **local and read-only**: it reads the repository's own
 * configuration files and the local D1 state. It never contacts a remote
 * environment, never applies a migration, never deploys, and never prints a
 * secret value — only variable *names*.
 *
 * The checks are the mistakes that break a beta deployment:
 *
 *  - a migration file that is not in the Drizzle journal (it would be applied
 *    out of order, or not at all, on the remote database);
 *  - a local database that is behind the migrations (the local build would
 *    exercise an older schema than the deployed one);
 *  - a binding that exists in one Worker but not in the other, or a missing
 *    `ATTACHMENTS` R2 binding in the local development environment — the
 *    local bucket drives the Miniflare simulation;
 *  - an R2 bucket name that does not match the documented per-environment
 *    name (a typo would silently point production at the wrong bucket, or
 *    at a bucket that does not exist, which fails the deploy);
 *  - a required local variable that is missing from `.env.local` or from the
 *    tracked template;
 *  - when the optional local release runbook is present, a configured binding or
 *    secret that the runbook does not mention (the check is skipped in a public
 *    checkout where the runbook is absent);
 *  - an OpenAPI document that is not a valid OpenAPI 3.1 contract (a parse
 *    succeeds on a document no client can call — see `scripts/validate-openapi.mjs`).
 *
 * Usage:
 *   node scripts/preflight.mjs         # every check, including the local-only ones
 *   node scripts/preflight.mjs --ci    # only the checks that need the repository's files
 *
 * Exit code: 0 = ready, 1 = blocked.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkOpenApiDocument } from "./validate-openapi.mjs";

/** Bindings the app Worker must expose in every environment. */
export const REQUIRED_APP_BINDINGS = {
  d1: ["DB"],
  ai: ["AI"],
  queues: ["WEBHOOK_EVENTS", "WEBHOOK_DELIVERY"],
};

/**
 * Bindings the app Worker must expose in the local development environment
 * only.
 *
 * The `ATTACHMENTS` R2 bucket is an **optional** capability in the deployed
 * environments: it is a separate Cloudflare service that may not be
 * provisioned yet, and a missing binding must not fail the deployment. The
 * local binding keeps the Miniflare simulation, so development and the
 * workers test suite still exercise the whole attachment feature.
 */
export const REQUIRED_DEV_APP_BINDINGS = {
  r2: ["ATTACHMENTS"],
};

/**
 * Bindings the jobs Worker must expose in every environment.
 *
 * The `AI` binding is required because the jobs Worker executes the
 * AI-assisted scheduled automations (src/lib/ai/automation-runner.ts), and
 * the built-in provider reads the binding from the Worker environment
 * (src/lib/ai/builtin-cloudflare.ts). Without it every built-in occurrence
 * fails with "the Cloudflare AI binding is unavailable" — a failure that is
 * only visible in the deployed environment.
 */
export const REQUIRED_JOBS_BINDINGS = {
  d1: ["DB"],
  queues: ["WEBHOOK_DELIVERY"],
  ai: ["AI"],
};

/** The R2 bucket each environment uses when attachment storage is enabled. */
export const EXPECTED_R2_BUCKETS = {
  dev: "esiray-attachments-dev",
  staging: "esiray-attachments-staging",
  production: "esiray-attachments",
};

/** Variables the local development environment must define. */
export const REQUIRED_LOCAL_ENV_VARS = [
  "NEXT_PUBLIC_APP_URL",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "ADMIN_EMAIL",
  "ADMIN_PASSWORD",
  "ADMIN_NAME",
  "MASTER_ENCRYPTION_KEY",
];

/** Names the release runbook must document for the app Worker. */
export const APP_WORKER_SECRET_NAMES = [
  "BETTER_AUTH_SECRET",
  "MASTER_ENCRYPTION_KEY",
  "ADMIN_PASSWORD",
  "PADDLE_API_KEY",
  "PADDLE_WEBHOOK_SECRET",
];

export const APP_WORKER_VAR_NAMES = [
  "NEXT_PUBLIC_APP_URL",
  "BETTER_AUTH_URL",
  "ADMIN_EMAIL",
  "ADMIN_NAME",
  "ALLOW_SEED",
  "ALLOW_DEPLOYED_BOOTSTRAP",
  "PADDLE_ENVIRONMENT",
  "PADDLE_PRICE_ID_STARTER",
  "PADDLE_PRICE_ID_PRO",
  "PADDLE_PRICE_ID_ENTERPRISE",
];

/**
 * Names the release runbook must document for the jobs Worker.
 *
 * The jobs Worker needs no Paddle price id: ESIray bills the monthly plan
 * price only, so there is no overage price and no one-time charge.
 */
export const JOBS_WORKER_SECRET_NAMES = [
  "MASTER_ENCRYPTION_KEY",
  "PADDLE_API_KEY",
  "PADDLE_WEBHOOK_SECRET",
  "AI_BUILTIN_KILLSWITCH",
];

export const JOBS_WORKER_VAR_NAMES = ["PADDLE_ENVIRONMENT"];

const ENVIRONMENT_KEYS = ["dev", "staging", "production"];

function stripJsonComments(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === "/" && text[index + 1] === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
      out += "\n";
      continue;
    }
    if (char === "/" && text[index + 1] === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index += 1;
      index += 1;
      continue;
    }
    out += char;
  }
  return out;
}

function parseJsonc(text) {
  const withoutComments = stripJsonComments(text);
  const withoutTrailingCommas = withoutComments.replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(withoutTrailingCommas);
}

function readJsonc(root, relativePath) {
  return parseJsonc(readFileSync(join(root, relativePath), "utf8"));
}

function environmentConfigs(config) {
  const environments = { dev: config };
  for (const key of ["staging", "production"]) {
    const section = config.env?.[key];
    if (section) environments[key] = section;
  }
  return environments;
}

function bindingNames(section, kind) {
  if (kind === "d1") return (section.d1_databases ?? []).map((entry) => entry.binding);
  if (kind === "ai") return section.ai ? [section.ai.binding] : [];
  if (kind === "queues") {
    const producers = (section.queues?.producers ?? []).map((entry) => entry.binding);
    const consumers = (section.queues?.consumers ?? []).map((entry) => entry.binding);
    return [...producers, ...consumers];
  }
  if (kind === "r2") return (section.r2_buckets ?? []).map((entry) => entry.binding);
  return [];
}

function pass(id, message) {
  return { id, status: "pass", message };
}

function warn(id, message) {
  return { id, status: "warn", message };
}

function fail(id, message) {
  return { id, status: "fail", message };
}

function checkMigrationChain(root) {
  const sqlDir = join(root, "drizzle");
  const files = readdirSync(sqlDir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => name.replace(/\.sql$/, ""))
    .sort();
  const journal = readJsonc(root, "drizzle/meta/_journal.json");
  const entries = journal.entries ?? [];
  const tags = entries.map((entry) => entry.tag);
  const missingFromJournal = files.filter((tag) => !tags.includes(tag));
  const missingFile = tags.filter((tag) => !files.includes(tag));
  const indexes = entries.map((entry) => entry.idx);
  const indexesSequential = indexes.every((value, index) => value === index);

  if (missingFromJournal.length > 0 || missingFile.length > 0) {
    return fail(
      "migrations:chain",
      `Drizzle journal and drizzle/*.sql disagree — not in journal: ${missingFromJournal.join(", ") || "none"}; no file: ${missingFile.join(", ") || "none"}`,
    );
  }
  if (!indexesSequential) {
    return fail(
      "migrations:chain",
      `Drizzle journal indexes are not sequential: ${indexes.join(", ")}`,
    );
  }
  return pass(
    "migrations:chain",
    `${files.length} migration files match the journal (${files[0]} … ${files[files.length - 1]})`,
  );
}

function defaultMigrationsLister(root) {
  const result = spawnSync(
    "npx",
    ["wrangler", "d1", "migrations", "list", "esiray-db-dev", "--local"],
    { cwd: root, encoding: "utf8", shell: process.platform === "win32" },
  );
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  return { ok: result.status === 0, output };
}

function checkLocalMigrations(root, lister) {
  const result = lister(root);
  if (!result.ok) {
    return warn(
      "migrations:local",
      "Could not read the local D1 migration state (wrangler failed) — run `npx wrangler d1 migrations list esiray-db-dev --local` by hand",
    );
  }
  if (/No migrations to apply/i.test(result.output)) {
    return pass("migrations:local", "Local D1 is fully migrated (nothing pending)");
  }
  const pending = [...result.output.matchAll(/\b(\d{4}_[a-z0-9_]+)(?:\.sql)?\b/gi)].map(
    (match) => match[1],
  );
  if (pending.length === 0) {
    return fail(
      "migrations:local",
      "Could not read the pending migrations from the wrangler output — run `npx wrangler d1 migrations list esiray-db-dev --local` by hand",
    );
  }
  return fail(
    "migrations:local",
    `Local D1 has ${pending.length} pending migration(s): ${pending.join(", ")} — apply them locally before the beta build`,
  );
}

function checkBindings(root) {
  const app = environmentConfigs(readJsonc(root, "wrangler.jsonc"));
  const jobs = environmentConfigs(readJsonc(root, "wrangler.jobs.jsonc"));
  const problems = [];

  for (const environment of ENVIRONMENT_KEYS) {
    const appSection = app[environment];
    const jobsSection = jobs[environment];
    if (!appSection || !jobsSection) {
      problems.push(`${environment}: missing configuration section`);
      continue;
    }
    for (const [kind, names] of Object.entries(REQUIRED_APP_BINDINGS)) {
      const present = bindingNames(appSection, kind);
      for (const name of names) {
        if (!present.includes(name))
          problems.push(`${environment}: app Worker is missing ${kind} binding ${name}`);
      }
    }
    for (const [kind, names] of Object.entries(REQUIRED_JOBS_BINDINGS)) {
      const present = bindingNames(jobsSection, kind);
      for (const name of names) {
        if (!present.includes(name))
          problems.push(`${environment}: jobs Worker is missing ${kind} binding ${name}`);
      }
    }
    const consumers = jobsSection.queues?.consumers ?? [];
    if (consumers.length === 0) problems.push(`${environment}: jobs Worker has no queue consumers`);
    for (const consumer of consumers) {
      if (!consumer.dead_letter_queue) {
        problems.push(`${environment}: queue consumer ${consumer.queue} has no dead-letter queue`);
      }
    }
  }

  const devSection = app.dev;
  for (const [kind, names] of Object.entries(REQUIRED_DEV_APP_BINDINGS)) {
    const present = bindingNames(devSection, kind);
    for (const name of names) {
      if (!present.includes(name)) {
        problems.push(`dev: app Worker is missing ${kind} binding ${name}`);
      }
    }
  }

  if (problems.length > 0) {
    return fail("bindings:workers", problems.join("; "));
  }
  return pass(
    "bindings:workers",
    `app and jobs Workers declare every required binding in ${ENVIRONMENT_KEYS.join(", ")}`,
  );
}

/**
 * Reports the attachment-storage state per environment.
 *
 * The `ATTACHMENTS` binding is optional in the deployed environments: the
 * R2 service may not be provisioned yet, and the deployment must still go
 * out. When a binding **is** declared its bucket name must match the
 * documented one — a typo would point the environment at the wrong bucket
 * (or at a bucket that does not exist, which fails the deploy).
 */
function checkR2Buckets(root) {
  const app = environmentConfigs(readJsonc(root, "wrangler.jsonc"));
  const problems = [];
  const found = [];
  const disabled = [];

  for (const environment of ENVIRONMENT_KEYS) {
    const section = app[environment];
    const buckets = section?.r2_buckets ?? [];
    const binding = buckets.find((entry) => entry.binding === "ATTACHMENTS");
    const expected = EXPECTED_R2_BUCKETS[environment];
    if (!binding) {
      if (environment === "dev") {
        problems.push(`${environment}: no ATTACHMENTS R2 binding`);
      } else {
        disabled.push(environment);
      }
      continue;
    }
    found.push(`${environment} → ${binding.bucket_name}`);
    if (binding.bucket_name !== expected) {
      problems.push(
        `${environment}: ATTACHMENTS points at "${binding.bucket_name}" but the documented bucket is "${expected}"`,
      );
    }
  }

  if (problems.length > 0) return fail("r2:buckets", problems.join("; "));
  const parts = [];
  if (found.length > 0) parts.push(`ATTACHMENTS bucket per environment — ${found.join(", ")}`);
  if (disabled.length > 0) {
    parts.push(
      `attachment storage disabled in ${disabled.join(", ")} — the R2 service is not provisioned there`,
    );
  }
  return pass("r2:buckets", parts.join("; "));
}

function parseEnvNames(text) {
  const names = new Set();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (match?.[1]) names.add(match[1]);
  }
  return names;
}

/**
 * The tracked env template must define every required variable.
 *
 * The template is the contract a fresh checkout follows, and it holds no
 * secret — which is what makes this half of the environment check safe to
 * run in CI.
 */
function checkEnvTemplate(root) {
  const templatePath = join(root, ".env.local.example");
  if (!existsSync(templatePath)) {
    return fail(
      "env:template",
      ".env.local.example is missing — the tracked env template is required",
    );
  }
  const templateNames = parseEnvNames(readFileSync(templatePath, "utf8"));
  const missingTemplate = REQUIRED_LOCAL_ENV_VARS.filter((name) => !templateNames.has(name));
  if (missingTemplate.length > 0) {
    return fail("env:template", `.env.local.example is missing: ${missingTemplate.join(", ")}`);
  }
  return pass("env:template", "the tracked env template defines every required variable");
}

/**
 * The local `.env.local` must define every required variable.
 *
 * The file is gitignored and holds the owner's secrets, so this check only
 * ever runs on a developer machine.
 */
function checkLocalEnv(root) {
  const localPath = join(root, ".env.local");
  if (!existsSync(localPath)) {
    return warn(
      "env:local",
      ".env.local does not exist — copy .env.local.example before running the app locally",
    );
  }
  const localNames = parseEnvNames(readFileSync(localPath, "utf8"));
  const missingLocal = REQUIRED_LOCAL_ENV_VARS.filter((name) => !localNames.has(name));
  if (missingLocal.length > 0) {
    return fail("env:local", `.env.local is missing: ${missingLocal.join(", ")}`);
  }
  return pass("env:local", "the local environment defines every required variable");
}

/**
 * Reads a variable's value from a dotenv-style file.
 *
 * @param {string} text
 * @param {string} name
 * @returns {string | null}
 */
function readEnvValue(text, name) {
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match || match[1] !== name) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, "");
    return value.length > 0 ? value : null;
  }
  return null;
}

/**
 * The billing environment must be one ESIray understands — an unknown value
 * would make the app throw on every billing call (or, before the hardening,
 * silently bill the sandbox instead of live billing).
 */
function checkPaddleEnvironment(root) {
  const localPath = join(root, ".env.local");
  if (!existsSync(localPath)) {
    return pass(
      "billing:environment",
      "no .env.local — the Paddle environment is not configured locally",
    );
  }
  const configured = readEnvValue(readFileSync(localPath, "utf8"), "PADDLE_ENVIRONMENT");
  if (!configured) {
    return pass(
      "billing:environment",
      "PADDLE_ENVIRONMENT is not set locally — the app defaults to the sandbox",
    );
  }
  const normalized = configured.toLowerCase();
  if (normalized !== "sandbox" && normalized !== "live") {
    return fail(
      "billing:environment",
      `PADDLE_ENVIRONMENT is "${configured}" — it must be "sandbox" or "live"`,
    );
  }
  return pass("billing:environment", `PADDLE_ENVIRONMENT is "${normalized}"`);
}

function containsTerm(text, term) {
  if (!/^[A-Za-z0-9_-]+$/.test(term)) return text.includes(term);
  return new RegExp(`(?<![A-Za-z0-9_-])${term}(?![A-Za-z0-9_-])`).test(text);
}

function checkRunbookCoverage(root) {
  const runbookPath = join(root, "OPERATIONS.md");
  if (!existsSync(runbookPath)) {
    return pass("docs:runbook", "OPERATIONS.md is not present — owner runbook check skipped");
  }
  const runbook = readFileSync(runbookPath, "utf8");
  const required = [
    ...APP_WORKER_SECRET_NAMES,
    ...APP_WORKER_VAR_NAMES,
    ...JOBS_WORKER_SECRET_NAMES,
    ...JOBS_WORKER_VAR_NAMES,
    "ATTACHMENTS",
    ...Object.values(EXPECTED_R2_BUCKETS),
  ];
  const missing = required.filter((name) => !containsTerm(runbook, name));
  if (missing.length > 0) {
    return fail(
      "docs:runbook",
      `OPERATIONS.md does not document: ${missing.join(", ")} — the owner follows the runbook at deploy time`,
    );
  }
  return pass("docs:runbook", "the release runbook documents every binding, secret and variable");
}

/**
 * Extracts the top-level `servers:` block from an OpenAPI document.
 *
 * @param {string} spec
 * @returns {{ urls: string[], block: string } | null}
 */
function extractOpenApiServers(spec) {
  const lines = spec.split(/\r?\n/);
  const start = lines.findIndex((line) => /^servers:\s*(#.*)?$/.test(line));
  if (start === -1) return null;

  const block = [];
  for (const line of lines.slice(start + 1)) {
    if (/^[A-Za-z0-9_.-]+\s*:/.test(line)) break;
    block.push(line);
  }

  const urls = [];
  for (const line of block) {
    const match = /^\s*-\s*url\s*:\s*(.+?)\s*$/.exec(line);
    if (match?.[1]) urls.push(match[1].replace(/^["']|["']$/g, ""));
  }
  return { urls, block: block.join("\n") };
}

function checkOpenApiServers(root) {
  const specPath = join(root, "public/openapi.yaml");
  if (!existsSync(specPath)) {
    return fail("openapi:servers", "public/openapi.yaml is missing");
  }
  const spec = readFileSync(specPath, "utf8");
  const servers = extractOpenApiServers(spec);

  if (!servers) {
    return pass(
      "openapi:servers",
      "the OpenAPI document declares no servers block — the default relative server applies",
    );
  }

  const absolute = servers.urls.filter((url) => /^https?:\/\//i.test(url));
  const placeholders = absolute.filter(
    (url) => /workers\.dev/i.test(url) || /placeholder|example\.com|<[^>]+>/i.test(url),
  );

  if (placeholders.length > 0) {
    return warn(
      "openapi:servers",
      `public/openapi.yaml still carries a placeholder server URL (${placeholders.join(", ")}) — use a relative URL ("/") so the spec always resolves against the origin serving it`,
    );
  }

  if (servers.urls.length === 0) {
    return warn(
      "openapi:servers",
      'public/openapi.yaml has a servers block without a url — declare a relative url ("/") so clients know the API origin',
    );
  }

  const relative = servers.urls.filter((url) => !/^https?:\/\//i.test(url));
  if (relative.length > 0) {
    return pass(
      "openapi:servers",
      `the OpenAPI server URL is relative (${relative.join(", ")}) — it resolves against the origin serving the spec`,
    );
  }

  return pass(
    "openapi:servers",
    `the OpenAPI server URLs are absolute and concrete (${absolute.join(", ")})`,
  );
}

/**
 * The checks that need nothing but the repository's own files.
 *
 * They read tracked configuration, never a secret and never a remote service,
 * so CI can run them unchanged. The local-only checks are the ones that need
 * the developer's own environment (`.env.local`) or the local D1 state.
 */
export const CI_CHECK_IDS = [
  "migrations:chain",
  "bindings:workers",
  "r2:buckets",
  "env:template",
  "openapi:servers",
  "openapi:valid",
];

/** The checks that need the local environment or the local D1 state. */
export const LOCAL_ONLY_CHECK_IDS = ["migrations:local", "env:local", "billing:environment"];

/**
 * Every check, in the order the local run reports them.
 *
 * The `id` is the check's identity in the report and decides whether CI runs
 * it (`CI_CHECK_IDS`) or only the local preflight does.
 */
const CHECKS = [
  { id: "migrations:chain", run: (root) => checkMigrationChain(root) },
  { id: "migrations:local", run: (root, lister) => checkLocalMigrations(root, lister) },
  { id: "bindings:workers", run: (root) => checkBindings(root) },
  { id: "r2:buckets", run: (root) => checkR2Buckets(root) },
  { id: "env:template", run: (root) => checkEnvTemplate(root) },
  { id: "env:local", run: (root) => checkLocalEnv(root) },
  { id: "billing:environment", run: (root) => checkPaddleEnvironment(root) },
  { id: "docs:runbook", run: (root) => checkRunbookCoverage(root) },
  { id: "openapi:servers", run: (root) => checkOpenApiServers(root) },
  { id: "openapi:valid", run: async (root) => checkOpenApiDocument(root) },
];

/**
 * Runs every local check.
 *
 * @param {{ root?: string, mode?: "local" | "ci", migrationsLister?: (root: string) => { ok: boolean, output: string } }} options
 */
export async function runPreflight(options = {}) {
  const root = options.root ?? process.cwd();
  const lister = options.migrationsLister ?? defaultMigrationsLister;
  const mode = options.mode ?? "local";
  const selected =
    mode === "ci" ? CHECKS.filter((check) => CI_CHECK_IDS.includes(check.id)) : CHECKS;

  const checks = [];
  for (const check of selected) {
    checks.push(await check.run(root, lister));
  }
  return { ok: checks.every((check) => check.status !== "fail"), checks };
}

const SYMBOLS = { pass: "PASS", warn: "WARN", fail: "FAIL" };

async function main() {
  const root = process.cwd();
  const mode = process.argv.includes("--ci") ? "ci" : "local";
  const { ok, checks } = await runPreflight({ root, mode });
  console.log(
    mode === "ci"
      ? "ESIray release preflight (CI mode — repository files only, no remote calls)\n"
      : "ESIray release preflight (local only — no remote calls)\n",
  );
  for (const check of checks) {
    console.log(`[${SYMBOLS[check.status]}] ${check.id}: ${check.message}`);
  }
  const failed = checks.filter((check) => check.status === "fail").length;
  const warned = checks.filter((check) => check.status === "warn").length;
  console.log(
    `\n${ok ? "Preflight passed" : "Preflight failed"} — ${checks.length} checks, ${failed} failed, ${warned} warnings`,
  );
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"))) {
  await main();
}
