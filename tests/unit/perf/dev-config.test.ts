import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPerfDevConfig, writePerfDevConfig } from "../../../performance/lib/dev-config.ts";
import { PerfServerError } from "../../../performance/lib/server.ts";

const BUILD_CONFIG = {
  name: "esiray",
  main: "index.js",
  compatibility_date: "2026-11-26",
  configPath: "E:/repo/wrangler.jsonc",
  userConfigPath: "E:/repo/wrangler.jsonc",
  ai: { binding: "AI" },
  send_email: [{ name: "EMAIL" }],
  assets: { directory: "../client", not_found_handling: "none" },
  d1_databases: [
    { binding: "DB", database_name: "esiray-db-dev", migrations_dir: "../../drizzle" },
  ],
  r2_buckets: [{ binding: "ATTACHMENTS", bucket_name: "esiray-attachments-dev" }],
};

function withBuildDir(config: unknown, action: (rootDir: string) => void): void {
  const rootDir = mkdtempSync(join(tmpdir(), "esiray-perf-devconfig-"));
  try {
    const serverDir = join(rootDir, "dist", "server");
    mkdirSync(serverDir, { recursive: true });
    if (config !== null) {
      writeFileSync(join(serverDir, "wrangler.json"), JSON.stringify(config), "utf8");
    }
    action(rootDir);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
}

describe("buildPerfDevConfig", () => {
  it("drops remote-only bindings and the build's config pointers", () => {
    const perfConfig = buildPerfDevConfig(BUILD_CONFIG);

    expect(perfConfig).not.toHaveProperty("ai");
    expect(perfConfig).not.toHaveProperty("send_email");
    expect(perfConfig).not.toHaveProperty("configPath");
    expect(perfConfig).not.toHaveProperty("userConfigPath");
  });

  it("keeps every binding the local runtime needs", () => {
    const perfConfig = buildPerfDevConfig(BUILD_CONFIG);

    expect(perfConfig.name).toBe("esiray");
    expect(perfConfig.main).toBe("index.js");
    expect(perfConfig.d1_databases).toEqual(BUILD_CONFIG.d1_databases);
    expect(perfConfig.r2_buckets).toEqual(BUILD_CONFIG.r2_buckets);
    expect(perfConfig.assets).toEqual(BUILD_CONFIG.assets);
  });

  it("leaves the build config untouched", () => {
    buildPerfDevConfig(BUILD_CONFIG);

    expect(BUILD_CONFIG.ai).toEqual({ binding: "AI" });
    expect(BUILD_CONFIG.configPath).toBe("E:/repo/wrangler.jsonc");
  });
});

describe("writePerfDevConfig", () => {
  it("writes the perf config next to the build config and returns its path", () => {
    withBuildDir(BUILD_CONFIG, (rootDir) => {
      const perfConfigPath = writePerfDevConfig(rootDir);

      expect(perfConfigPath).toBe(join(rootDir, "dist", "server", "wrangler.perf.json"));
      const written = JSON.parse(readFileSync(perfConfigPath, "utf8")) as Record<string, unknown>;
      expect(written).not.toHaveProperty("ai");
      expect(written).not.toHaveProperty("userConfigPath");
      expect(written.d1_databases).toEqual(BUILD_CONFIG.d1_databases);
    });
  });

  it("fails when the build output is missing", () => {
    withBuildDir(null, (rootDir) => {
      expect(() => writePerfDevConfig(rootDir)).toThrow(PerfServerError);
    });
  });

  it("fails when the build config is not a JSON object", () => {
    withBuildDir([], (rootDir) => {
      expect(() => writePerfDevConfig(rootDir)).toThrow(PerfServerError);
    });
  });

  it("fails when the build config is not valid JSON", () => {
    withBuildDir(null, (rootDir) => {
      writeFileSync(join(rootDir, "dist", "server", "wrangler.json"), "{not json", "utf8");
      expect(() => writePerfDevConfig(rootDir)).toThrow(PerfServerError);
    });
  });
});
