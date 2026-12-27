import { describe, expect, it, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  CI_CHECK_IDS,
  EXPECTED_R2_BUCKETS,
  LOCAL_ONLY_CHECK_IDS,
  REQUIRED_LOCAL_ENV_VARS,
  runPreflight,
} from "../../../scripts/preflight.mjs";

interface R2Binding {
  binding: string;
  bucket_name: string;
}

interface EnvironmentFixture {
  r2_buckets: R2Binding[];
  [key: string]: unknown;
}

interface AppConfigFixture {
  r2_buckets: R2Binding[];
  env: {
    staging: EnvironmentFixture;
    production: EnvironmentFixture;
  };
  [key: string]: unknown;
}

interface FixtureOptions {
  appConfig?: AppConfigFixture;
  jobsConfig?: unknown;
  journal?: unknown;
  migrationFiles?: string[];
  envLocal?: string;
  envTemplate?: string;
  runbook?: string;
  openapi?: string;
}

interface PreflightResult {
  ok: boolean;
  checks: Array<{ id: string; status: "pass" | "warn" | "fail"; message: string }>;
}

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeFile(root: string, relativePath: string, contents: string): void {
  const target = join(root, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents, "utf8");
}

/**
 * A valid OpenAPI 3.1 document with the given `servers:` block.
 *
 * The preflight validates the contract semantically, so the fixture has to be
 * a real document — a `servers:` block on its own is not a valid contract.
 */
function openApiWithServers(serversBlock: string): string {
  return `openapi: 3.1.0
info:
  title: ESIray
  version: 1.0.0
${serversBlock}paths:
  /api/v1/send:
    post:
      operationId: sendEmail
      responses:
        "200":
          description: Accepted
`;
}

function defaultAppConfig(): AppConfigFixture {
  return {
    name: "esiray",
    d1_databases: [{ binding: "DB", database_name: "esiray-db-dev" }],
    queues: {
      producers: [
        { binding: "WEBHOOK_EVENTS", queue: "esiray-webhook-events-dev" },
        { binding: "WEBHOOK_DELIVERY", queue: "esiray-webhook-delivery-dev" },
      ],
    },
    ai: { binding: "AI" },
    r2_buckets: [{ binding: "ATTACHMENTS", bucket_name: EXPECTED_R2_BUCKETS.dev }],
    env: {
      staging: {
        d1_databases: [{ binding: "DB", database_name: "esiray-db-staging" }],
        queues: {
          producers: [
            { binding: "WEBHOOK_EVENTS", queue: "esiray-webhook-events-staging" },
            { binding: "WEBHOOK_DELIVERY", queue: "esiray-webhook-delivery-staging" },
          ],
        },
        ai: { binding: "AI" },
        r2_buckets: [{ binding: "ATTACHMENTS", bucket_name: EXPECTED_R2_BUCKETS.staging }],
      },
      production: {
        d1_databases: [{ binding: "DB", database_name: "esiray-db" }],
        queues: {
          producers: [
            { binding: "WEBHOOK_EVENTS", queue: "esiray-webhook-events" },
            { binding: "WEBHOOK_DELIVERY", queue: "esiray-webhook-delivery" },
          ],
        },
        ai: { binding: "AI" },
        r2_buckets: [{ binding: "ATTACHMENTS", bucket_name: EXPECTED_R2_BUCKETS.production }],
      },
    },
  };
}

function defaultJobsConfig(): unknown {
  return {
    name: "esiray-jobs",
    d1_databases: [{ binding: "DB", database_name: "esiray-db-dev" }],
    queues: {
      producers: [{ binding: "WEBHOOK_DELIVERY", queue: "esiray-webhook-delivery-dev" }],
      consumers: [
        {
          queue: "esiray-webhook-events-dev",
          dead_letter_queue: "esiray-webhook-events-dlq-dev",
        },
        {
          queue: "esiray-webhook-delivery-dev",
          dead_letter_queue: "esiray-webhook-delivery-dlq-dev",
        },
      ],
    },
    ai: { binding: "AI" },
    env: {
      staging: {
        d1_databases: [{ binding: "DB", database_name: "esiray-db-staging" }],
        queues: {
          producers: [{ binding: "WEBHOOK_DELIVERY", queue: "esiray-webhook-delivery-staging" }],
          consumers: [
            {
              queue: "esiray-webhook-events-staging",
              dead_letter_queue: "esiray-webhook-events-dlq-staging",
            },
          ],
        },
        ai: { binding: "AI" },
      },
      production: {
        d1_databases: [{ binding: "DB", database_name: "esiray-db" }],
        queues: {
          producers: [{ binding: "WEBHOOK_DELIVERY", queue: "esiray-webhook-delivery" }],
          consumers: [
            {
              queue: "esiray-webhook-events",
              dead_letter_queue: "esiray-webhook-events-dlq",
            },
          ],
        },
        ai: { binding: "AI" },
      },
    },
  };
}

function defaultJournal(tags: string[]): unknown {
  return {
    version: "7",
    dialect: "sqlite",
    entries: tags.map((tag, index) => ({ idx: index, version: "6", when: index, tag })),
  };
}

function defaultEnvFile(): string {
  return `${REQUIRED_LOCAL_ENV_VARS.map((name) => `${name}=value`).join("\n")}\n`;
}

function defaultRunbook(): string {
  return [
    "# Runbook",
    "## Bindings",
    "`DB`, `AI`, `WEBHOOK_EVENTS`, `WEBHOOK_DELIVERY`, `ATTACHMENTS`",
    "## Buckets",
    "`esiray-attachments-dev`, `esiray-attachments-staging`, `esiray-attachments`",
    "## Secrets",
    "`BETTER_AUTH_SECRET`, `MASTER_ENCRYPTION_KEY`, `ADMIN_PASSWORD`, `PADDLE_API_KEY`,",
    "`PADDLE_WEBHOOK_SECRET`, `AI_BUILTIN_KILLSWITCH`",
    "## Vars",
    "`NEXT_PUBLIC_APP_URL`, `BETTER_AUTH_URL`, `ADMIN_EMAIL`, `ADMIN_NAME`, `ALLOW_SEED`,",
    "`ALLOW_DEPLOYED_BOOTSTRAP`, `PADDLE_ENVIRONMENT`, `PADDLE_PRICE_ID_STARTER`,",
    "`PADDLE_PRICE_ID_PRO`, `PADDLE_PRICE_ID_ENTERPRISE`",
  ].join("\n");
}

function createFixture(options: FixtureOptions = {}): string {
  const root = mkdtempSync(join(tmpdir(), "esiray-preflight-"));
  tempDirs.push(root);
  const tags = options.migrationFiles ?? ["0018_alpha", "0019_beta"];
  const journal = options.journal ?? defaultJournal(tags);

  writeFile(root, "drizzle/meta/_journal.json", JSON.stringify(journal, null, 2));
  for (const tag of tags) {
    writeFile(root, `drizzle/${tag}.sql`, "-- migration\n");
  }
  writeFile(
    root,
    "wrangler.jsonc",
    JSON.stringify(options.appConfig ?? defaultAppConfig(), null, 2),
  );
  writeFile(
    root,
    "wrangler.jobs.jsonc",
    JSON.stringify(options.jobsConfig ?? defaultJobsConfig(), null, 2),
  );
  writeFile(root, ".env.local.example", options.envTemplate ?? defaultEnvFile());
  writeFile(root, ".env.local", options.envLocal ?? defaultEnvFile());
  writeFile(root, "OPERATIONS.md", options.runbook ?? defaultRunbook());
  writeFile(
    root,
    "public/openapi.yaml",
    options.openapi ??
      openApiWithServers("servers:\n  - url: /\n    description: This deployment\n"),
  );
  return root;
}

function run(root: string, output = "No migrations to apply!"): Promise<PreflightResult> {
  return runPreflight({
    root,
    migrationsLister: () => ({ ok: true, output }),
  }) as Promise<PreflightResult>;
}

function runCi(
  root: string,
  lister?: () => { ok: boolean; output: string },
): Promise<PreflightResult> {
  return runPreflight({
    root,
    mode: "ci",
    migrationsLister: lister ?? (() => ({ ok: true, output: "No migrations to apply!" })),
  }) as Promise<PreflightResult>;
}

function findCheck(result: PreflightResult, id: string): PreflightResult["checks"][number] {
  const found = result.checks.find((entry) => entry.id === id);
  if (!found) throw new Error(`check ${id} was not reported`);
  return found;
}

describe("release preflight", () => {
  it("reports every check as passing for a complete repository", async () => {
    const root = createFixture();

    const result = await run(root);

    expect(result.ok).toBe(true);
    expect(result.checks.map((entry) => entry.status)).toEqual([
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
    ]);
  });

  it("fails when a migration file is missing from the Drizzle journal", async () => {
    const root = createFixture({ migrationFiles: ["0018_alpha", "0019_beta"] });
    writeFile(root, "drizzle/0020_gamma.sql", "-- migration\n");

    const result = await run(root);

    expect(result.ok).toBe(false);
    const chain = findCheck(result, "migrations:chain");
    expect(chain.status).toBe("fail");
    expect(chain.message).toContain("0020_gamma");
  });

  it("fails when the journal references a migration file that does not exist", async () => {
    const root = createFixture({
      migrationFiles: ["0018_alpha"],
      journal: defaultJournal(["0018_alpha", "0019_missing"]),
    });

    const result = await run(root);

    expect(result.ok).toBe(false);
    expect(findCheck(result, "migrations:chain").status).toBe("fail");
  });

  it("fails when the local database still has pending migrations", async () => {
    const root = createFixture();

    const result = await run(root, "0000_low_terrax\n0019_beta");

    expect(result.ok).toBe(false);
    const local = findCheck(result, "migrations:local");
    expect(local.status).toBe("fail");
    expect(local.message).toContain("0019_beta");
  });

  it("reads the pending migrations from a wrangler table with .sql file names", async () => {
    const root = createFixture();
    const output = [
      "Migrations on esiray-db-dev:",
      "┌───────────────────────────┬──────────────────────────┐",
      "│ Name                      │ Applied At               │",
      "├───────────────────────────┼──────────────────────────┤",
      "│ 0022_curious_nextwave.sql │ 2026-11-24T10:00:00.000Z │",
      "└───────────────────────────┴──────────────────────────┘",
    ].join("\n");

    const result = await run(root, output);

    expect(result.ok).toBe(false);
    const local = findCheck(result, "migrations:local");
    expect(local.status).toBe("fail");
    expect(local.message).toContain("0022_curious_nextwave");
    expect(local.message).toContain("1 pending migration(s)");
  });

  it("fails when the local development Worker has no ATTACHMENTS R2 binding", async () => {
    const appConfig = defaultAppConfig();
    appConfig.r2_buckets = [];
    const root = createFixture({ appConfig });

    const result = await run(root);

    expect(result.ok).toBe(false);
    const bindings = findCheck(result, "bindings:workers");
    expect(bindings.status).toBe("fail");
    expect(bindings.message).toContain("ATTACHMENTS");
  });

  it("passes when the deployed environments have no ATTACHMENTS R2 binding", async () => {
    const appConfig = defaultAppConfig();
    appConfig.env.staging.r2_buckets = [];
    appConfig.env.production.r2_buckets = [];
    const root = createFixture({ appConfig });

    const result = await run(root);

    expect(result.ok).toBe(true);
    const bindings = findCheck(result, "bindings:workers");
    expect(bindings.status).toBe("pass");
    const buckets = findCheck(result, "r2:buckets");
    expect(buckets.status).toBe("pass");
    expect(buckets.message).toContain("disabled in staging, production");
  });

  it("fails when an ATTACHMENTS bucket does not match the documented name", async () => {
    const appConfig = defaultAppConfig();
    appConfig.env.production.r2_buckets = [
      { binding: "ATTACHMENTS", bucket_name: "esiray-attachments-staging" },
    ];
    const root = createFixture({ appConfig });

    const result = await run(root);

    expect(result.ok).toBe(false);
    const buckets = findCheck(result, "r2:buckets");
    expect(buckets.status).toBe("fail");
    expect(buckets.message).toContain(EXPECTED_R2_BUCKETS.production);
  });

  it("fails when the local environment is missing a required variable", async () => {
    const envLocal = defaultEnvFile().replace(/^MASTER_ENCRYPTION_KEY=.*$/m, "");
    const root = createFixture({ envLocal });

    const result = await run(root);

    expect(result.ok).toBe(false);
    const local = findCheck(result, "env:local");
    expect(local.status).toBe("fail");
    expect(local.message).toContain("MASTER_ENCRYPTION_KEY");
  });

  it("flags a configured runbook that does not document the R2 buckets", async () => {
    const root = createFixture({
      runbook: defaultRunbook()
        .replace(/`esiray-attachments-dev`/g, "the dev bucket")
        .replace(/`esiray-attachments-staging`/g, "the staging bucket")
        .replace(/`esiray-attachments`/g, "the production bucket"),
    });

    const result = await run(root);

    expect(result.ok).toBe(false);
    const runbook = findCheck(result, "docs:runbook");
    expect(runbook.status).toBe("fail");
    expect(runbook.message).toContain("esiray-attachments");
  });

  it("skips the runbook coverage check when no local runbook exists", async () => {
    const root = createFixture();
    rmSync(join(root, "OPERATIONS.md"), { force: true });

    const result = await run(root);

    expect(result.ok).toBe(true);
    const runbook = findCheck(result, "docs:runbook");
    expect(runbook.status).toBe("pass");
    expect(runbook.message).toContain("skipped");
  });

  it("warns without failing when the OpenAPI server URL is still a placeholder", async () => {
    const root = createFixture({
      openapi: openApiWithServers(
        "servers:\n  - url: https://esiray.workers.dev\n    description: Production\n",
      ),
    });

    const result = await run(root);

    expect(result.ok).toBe(true);
    const servers = findCheck(result, "openapi:servers");
    expect(servers.status).toBe("warn");
    expect(servers.message).toContain("placeholder");
  });

  it("warns when the placeholder wording is removed but the placeholder URL stays", async () => {
    const root = createFixture({
      openapi: openApiWithServers(
        "servers:\n  - url: https://esiray.workers.dev\n    description: Production\n",
      ),
    });

    const result = await run(root);

    expect(result.ok).toBe(true);
    const servers = findCheck(result, "openapi:servers");
    expect(servers.status).toBe("warn");
    expect(servers.message).toContain("esiray.workers.dev");
  });

  it("passes when the OpenAPI server URL is relative to the serving origin", async () => {
    const root = createFixture({
      openapi: openApiWithServers("servers:\n  - url: /\n    description: This deployment\n"),
    });

    const result = await run(root);

    expect(result.ok).toBe(true);
    const servers = findCheck(result, "openapi:servers");
    expect(servers.status).toBe("pass");
    expect(servers.message).toContain("relative");
  });

  it("passes when the OpenAPI server URL is a concrete absolute origin", async () => {
    const root = createFixture({
      openapi: openApiWithServers(
        "servers:\n  - url: https://api.esiray.com\n    description: Production\n",
      ),
    });

    const result = await run(root);

    expect(result.ok).toBe(true);
    const servers = findCheck(result, "openapi:servers");
    expect(servers.status).toBe("pass");
    expect(servers.message).toContain("api.esiray.com");
  });

  it("fails when the OpenAPI contract is not a valid OpenAPI 3.1 document", async () => {
    const root = createFixture({
      openapi: `openapi: 3.1.0
info:
  version: 1.0.0
servers:
  - url: /
    description: This deployment
paths:
  /api/v1/send:
    post:
      operationId: sendEmail
      responses:
        "200":
          description: Accepted
`,
    });

    const result = await run(root);

    expect(result.ok).toBe(false);
    const contract = findCheck(result, "openapi:valid");
    expect(contract.status).toBe("fail");
    expect(contract.message).toContain("not a valid OpenAPI 3.1 document");
  });

  it("fails when the OpenAPI contract file is missing", async () => {
    const root = createFixture();
    rmSync(join(root, "public", "openapi.yaml"), { force: true });

    const result = await run(root);

    expect(result.ok).toBe(false);
    const contract = findCheck(result, "openapi:valid");
    expect(contract.status).toBe("fail");
    expect(contract.message).toContain("missing");
  });

  it("fails when PADDLE_ENVIRONMENT is not a value the app understands", async () => {
    const root = createFixture({
      envLocal: `${defaultEnvFile()}PADDLE_ENVIRONMENT=production\n`,
    });

    const result = await run(root);

    expect(result.ok).toBe(false);
    const billing = findCheck(result, "billing:environment");
    expect(billing.status).toBe("fail");
    expect(billing.message).toContain("production");
  });

  it("passes when PADDLE_ENVIRONMENT names the live environment", async () => {
    const root = createFixture({
      envLocal: `${defaultEnvFile()}PADDLE_ENVIRONMENT=live\n`,
    });

    const result = await run(root);

    expect(result.ok).toBe(true);
    const billing = findCheck(result, "billing:environment");
    expect(billing.status).toBe("pass");
    expect(billing.message).toContain("live");
  });
});

describe("release preflight in CI mode", () => {
  it("runs exactly the checks that need nothing but the repository's files", async () => {
    const root = createFixture();

    const result = await runCi(root);

    expect(result.ok).toBe(true);
    expect(result.checks.map((entry) => entry.id)).toEqual(CI_CHECK_IDS);
    for (const id of LOCAL_ONLY_CHECK_IDS) {
      expect(result.checks.some((entry) => entry.id === id)).toBe(false);
    }
  });

  it("never reads the local D1 migration state", async () => {
    const root = createFixture();
    let listerCalls = 0;

    await runCi(root, () => {
      listerCalls += 1;
      return { ok: true, output: "No migrations to apply!" };
    });

    expect(listerCalls).toBe(0);
  });

  it("still fails when a migration file is missing from the Drizzle journal", async () => {
    const root = createFixture({ migrationFiles: ["0018_alpha", "0019_beta"] });
    writeFile(root, "drizzle/0020_gamma.sql", "-- migration\n");

    const result = await runCi(root);

    expect(result.ok).toBe(false);
    expect(findCheck(result, "migrations:chain").status).toBe("fail");
  });

  it("still fails when the tracked env template is missing a required variable", async () => {
    const envTemplate = defaultEnvFile().replace(/^MASTER_ENCRYPTION_KEY=.*$/m, "");
    const root = createFixture({ envTemplate });

    const result = await runCi(root);

    expect(result.ok).toBe(false);
    const template = findCheck(result, "env:template");
    expect(template.status).toBe("fail");
    expect(template.message).toContain("MASTER_ENCRYPTION_KEY");
  });

  it("still fails when the OpenAPI contract is not a valid OpenAPI 3.1 document", async () => {
    const root = createFixture({
      openapi: `openapi: 3.1.0
info:
  version: 1.0.0
paths:
  /api/v1/send:
    post:
      operationId: sendEmail
      responses:
        "200":
          description: Accepted
`,
    });

    const result = await runCi(root);

    expect(result.ok).toBe(false);
    expect(findCheck(result, "openapi:valid").status).toBe("fail");
  });

  it("does not fail when the local environment is missing, because CI has none", async () => {
    const root = createFixture();
    rmSync(join(root, ".env.local"), { force: true });

    const result = await runCi(root);

    expect(result.ok).toBe(true);
    expect(result.checks.some((entry) => entry.id === "env:local")).toBe(false);
  });
});
