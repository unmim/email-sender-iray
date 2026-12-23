import baseConfig from "./vitest.config";
import { expandedTestFiles } from "./stryker.shared.mjs";

const config = {
  ...baseConfig,
  test: {
    ...baseConfig.test,
    environment: "node",
    include: expandedTestFiles,
  },
};

export default config;
