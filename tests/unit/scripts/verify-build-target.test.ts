import { describe, expect, it } from "vitest";
import {
  EXPECTED_DATABASE_BY_ENVIRONMENT,
  verifyBuildTargetConfig,
} from "../../../scripts/verify-build-target.mjs";

function configFor(
  environment: "staging" | "production" | "dev",
  overrides: Record<string, unknown> = {},
) {
  const database = EXPECTED_DATABASE_BY_ENVIRONMENT[environment];
  return {
    name:
      environment === "production"
        ? "esiray"
        : environment === "staging"
          ? "esiray-staging"
          : "esiray",
    d1_databases: [
      {
        binding: "DB",
        database_name: database.name,
        database_id: database.id,
      },
    ],
    ...overrides,
  };
}

describe("verifyBuildTargetConfig", () => {
  it("accepts a production build flattened to the production Worker and D1 database", () => {
    const result = verifyBuildTargetConfig(configFor("production"), "production", "esiray");
    expect(result).toEqual({
      ok: true,
      message: "Build target verified: production/esiray (DB esiray-db)",
    });
  });

  it("accepts a staging build flattened to the staging Worker and D1 database", () => {
    const result = verifyBuildTargetConfig(configFor("staging"), "staging", "esiray-staging");
    expect(result.ok).toBe(true);
    expect(result.message).toContain("staging/esiray-staging");
  });

  it("rejects a dev database emitted for a production build", () => {
    const devDatabase = EXPECTED_DATABASE_BY_ENVIRONMENT.dev;
    const result = verifyBuildTargetConfig(
      configFor("production", {
        d1_databases: [
          {
            binding: "DB",
            database_name: devDatabase.name,
            database_id: devDatabase.id,
          },
        ],
      }),
      "production",
      "esiray",
    );
    expect(result.ok).toBe(false);
    expect(result.message).toContain("mis-targeted");
    expect(result.message).toContain("esiray-db-dev");
  });

  it("rejects the dev zero database id even when the database name matches", () => {
    const result = verifyBuildTargetConfig(
      configFor("production", {
        d1_databases: [
          {
            binding: "DB",
            database_name: "esiray-db",
            database_id: "00000000-0000-0000-0000-000000000000",
          },
        ],
      }),
      "production",
      "esiray",
    );
    expect(result.ok).toBe(false);
    expect(result.message).toContain("00000000-0000-0000-0000-000000000000");
  });

  it("rejects a build targeting the wrong worker name", () => {
    const result = verifyBuildTargetConfig(configFor("production"), "production", "esiray-staging");
    expect(result.ok).toBe(false);
    expect(result.message).toContain("name=esiray");
  });

  it("rejects a missing DB binding or malformed config", () => {
    expect(
      verifyBuildTargetConfig(configFor("production", { d1_databases: [] }), "production", "esiray")
        .ok,
    ).toBe(false);
    expect(verifyBuildTargetConfig(null, "production", "esiray").ok).toBe(false);
    expect(
      verifyBuildTargetConfig(
        configFor("production", { d1_databases: [null] }),
        "production",
        "esiray",
      ).ok,
    ).toBe(false);
  });

  it("rejects an unknown target environment", () => {
    const result = verifyBuildTargetConfig(configFor("production"), "qa", "esiray");
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Unknown target environment");
  });
});
