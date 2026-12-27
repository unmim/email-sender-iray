import { baseConfig, expandedTargets } from "./stryker.shared.mjs";

const config = {
  ...baseConfig,
  mutate: expandedTargets,
  vitest: {
    ...baseConfig.vitest,
    configFile: "vitest.mutation.expanded.config.ts",
  },
  thresholds: {
    ...baseConfig.thresholds,
    break: 89,
  },
};

export default config;
