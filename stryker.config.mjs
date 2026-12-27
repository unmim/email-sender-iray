import { baseConfig, targetedTargets } from "./stryker.shared.mjs";

const config = {
  ...baseConfig,
  mutate: targetedTargets,
  thresholds: {
    ...baseConfig.thresholds,
    break: 90,
  },
};

export default config;
