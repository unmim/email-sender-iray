import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const EXPECTED_DATABASE_BY_ENVIRONMENT = {
  development: {
    name: "esiray-db-dev",
    id: "00000000-0000-0000-0000-000000000000",
  },
  dev: {
    name: "esiray-db-dev",
    id: "00000000-0000-0000-0000-000000000000",
  },
  staging: {
    name: "esiray-db-staging",
    id: "f0320ffa-f909-499f-9e53-58186359c4e6",
  },
  production: {
    name: "esiray-db",
    id: "7e1bb2fb-3806-4326-969a-0a5322f5ec93",
  },
};

/**
 * Validates the flattened Wrangler config emitted by the Cloudflare Vite
 * plugin for a targeted build environment.
 */
export function verifyBuildTargetConfig(config, expectedEnvironment, expectedName) {
  const expectedDatabase = EXPECTED_DATABASE_BY_ENVIRONMENT[expectedEnvironment];
  if (!expectedDatabase) {
    return {
      ok: false,
      message: `Unknown target environment "${String(expectedEnvironment)}". Expected one of: ${Object.keys(EXPECTED_DATABASE_BY_ENVIRONMENT).join(", ")}`,
    };
  }

  const database = Array.isArray(config?.d1_databases)
    ? config.d1_databases.find((entry) => entry?.binding === "DB")
    : undefined;
  const actualDatabaseName = database?.database_name;
  const actualDatabaseId = database?.database_id;

  if (
    config?.name !== expectedName ||
    actualDatabaseName !== expectedDatabase.name ||
    actualDatabaseId !== expectedDatabase.id
  ) {
    return {
      ok: false,
      message:
        `Build mis-targeted: name=${String(config?.name)} database=${String(actualDatabaseName)} (${String(actualDatabaseId)}) ` +
        `(expected ${expectedEnvironment}/${expectedName} with DB ${expectedDatabase.name} (${expectedDatabase.id}))`,
    };
  }

  return {
    ok: true,
    message: `Build target verified: ${expectedEnvironment}/${expectedName} (DB ${expectedDatabase.name})`,
  };
}

function runCli() {
  const [expectedEnvironment, expectedName, configPath = "dist/server/wrangler.json"] =
    process.argv.slice(2);

  if (!expectedEnvironment || !expectedName) {
    console.error(
      "Usage: node scripts/verify-build-target.mjs <targetEnvironment> <workerName> [configPath]",
    );
    process.exit(1);
  }

  if (!EXPECTED_DATABASE_BY_ENVIRONMENT[expectedEnvironment]) {
    const result = verifyBuildTargetConfig({}, expectedEnvironment, expectedName);
    console.error(result.message);
    process.exit(1);
  }

  let config;
  try {
    config = JSON.parse(readFileSync(configPath, "utf8"));
  } catch (error) {
    console.error(
      `Build config unreadable at ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }

  const result = verifyBuildTargetConfig(config, expectedEnvironment, expectedName);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(result.message);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
