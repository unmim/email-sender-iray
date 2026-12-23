import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsPath = path.join(dirname, "drizzle");

const migrations = await readD1Migrations(migrationsPath);

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(dirname, "src"),
    },
  },
  plugins: [
    cloudflareTest({
      miniflare: {
        compatibilityDate: "2024-12-30",
        compatibilityFlags: ["nodejs_compat"],
        d1Databases: ["DB"],
        r2Buckets: ["ATTACHMENTS"],
        bindings: {
          TEST_MIGRATIONS: JSON.stringify(migrations),
          BETTER_AUTH_SECRET: "0123456789abcdef".repeat(4),
          MASTER_ENCRYPTION_KEY: "0f".repeat(32),
        },
      },
    }),
  ],
  test: {
    globals: true,
    include: ["tests/workers/**/*.test.ts", "tests/integration/**/*.test.ts"],
    setupFiles: ["./tests/workers/setup-migrations.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "html"],
    },
  },
});
