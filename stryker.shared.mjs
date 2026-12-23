export const targetedTargets = [
  "src/lib/services/auth.ts",
  "src/lib/org-role.ts",
  "src/lib/api-keys.ts",
  "src/lib/api/idempotency.ts",
  "src/lib/paddle/signature.ts",
  "src/lib/rate-limit.ts",
  "src/lib/circuit-breaker.ts",
  "src/lib/plan-entitlement.ts",
  "src/lib/send-engine.ts",
  "src/lib/routing.ts",
  "src/lib/billing/retention-purge.ts",
  "src/actions/organizations/delete.ts",
  "src/actions/email-schedules/pause.ts",
  "src/actions/email-schedules/delete.ts",
  "src/actions/email-schedules/get.ts",
  "src/actions/plans/entitlement.ts",
];

export const targetedTestFiles = [
  "tests/unit/lib/services/auth.test.ts",
  "tests/unit/lib/org-role.test.ts",
  "tests/unit/lib/api-keys.test.ts",
  "tests/unit/lib/api/idempotency.test.ts",
  "tests/unit/lib/paddle/signature.test.ts",
  "tests/unit/lib/rate-limit.test.ts",
  "tests/unit/lib/circuit-breaker.test.ts",
  "tests/unit/lib/plan-entitlement.test.ts",
  "tests/unit/lib/plan-entitlement-seed-order.test.ts",
  "tests/unit/lib/plan-entitlement-missing-free.test.ts",
  "tests/unit/lib/send-engine.test.ts",
  "tests/unit/lib/send-engine-provider-down.test.ts",
  "tests/unit/lib/routing.test.ts",
  "tests/unit/lib/routing-resolve.test.ts",
  "tests/unit/lib/billing/retention-purge.test.ts",
  "tests/unit/actions/organizations/delete.test.ts",
  "tests/unit/actions/email-schedules/pause.test.ts",
  "tests/unit/actions/email-schedules/delete.test.ts",
  "tests/unit/actions/email-schedules/get.test.ts",
  "tests/unit/actions/plans/entitlement.test.ts",
];

export const expandedTargets = [
  ...targetedTargets,
  "src/lib/api-key-scopes.ts",
  "src/lib/current-organization.ts",
  "src/lib/scheduled-at.ts",
  "src/lib/webhooks/validate-endpoint-url.ts",
];

export const expandedTestFiles = [
  ...targetedTestFiles,
  "tests/unit/lib/api-key-scopes.test.ts",
  "tests/unit/lib/current-organization.test.ts",
  "tests/unit/lib/scheduled-at.test.ts",
  "tests/unit/lib/webhooks/validate-endpoint-url.test.ts",
];

export const baseConfig = {
  plugins: ["@stryker-mutator/vitest-runner"],
  testRunner: "vitest",
  // Use `related: true` without a global `testFiles` filter: Stryker scopes
  // static mutants through Vitest related-test discovery. A global config
  // `testFiles` list triggers runtime static-mutant activation and false
  // survivors in the Vitest runner. The scoped Vitest configs supply `include`.
  vitest: {
    configFile: "vitest.mutation.config.ts",
    related: true,
  },
  coverageAnalysis: "perTest",
  reporters: ["clear-text", "dots", "html", "json"],
  htmlReporter: {
    fileName: "reports/mutation/index.html",
  },
  jsonReporter: {
    fileName: "reports/mutation/mutation.json",
  },
  thresholds: {
    high: 90,
    low: 75,
    break: null,
  },
  concurrency: 2,
  timeoutMS: 30000,
  timeoutFactor: 1.5,
  dryRunTimeoutMinutes: 10,
  tempDirName: ".stryker-tmp",
  cleanTempDir: "always",
  ignorePatterns: [
    ".next",
    "coverage",
    "test-results",
    "playwright-report",
    "performance/results",
    "tests/perf/results",
  ],
};
