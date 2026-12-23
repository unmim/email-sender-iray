import baseConfig from "./vitest.config";
import { targetedTestFiles } from "./stryker.shared.mjs";

const config = {
  ...baseConfig,
  test: {
    ...baseConfig.test,
    // Mutation targets are pure-logic modules; the node environment avoids
    // booting jsdom for every mutant run while tests still stub DOM APIs.
    environment: "node",
    include: targetedTestFiles,
  },
};

export default config;
