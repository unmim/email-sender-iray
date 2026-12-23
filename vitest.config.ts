import { defineConfig } from "vitest/config";
import path from "path";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "cloudflare:workers": path.resolve(import.meta.dirname, "tests/stubs/cloudflare-workers.ts"),
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.{ts,tsx}"],
    exclude: ["tests/e2e/**", "tests/workers/**", "tests/integration/**", "node_modules", ".next"],
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: "v8",
      reporter: ["text"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/actions/**/index.ts",
        "src/actions/_lib/auth.ts",
        "src/components/auth/**",
        "src/app/**/layout.tsx",
        "src/app/dashboard/**",
        "src/proxy.ts",
        "src/shims/**",
        "src/types/**",
        "src/**/index.ts",
        "src/lib/db/schema/**",
        "**/*.d.ts",
      ],
      thresholds: {
        statements: 80,
        branches: 70,
        functions: 80,
        lines: 80,
      },
    },
  },
});
