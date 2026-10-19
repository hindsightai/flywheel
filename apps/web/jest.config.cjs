const nextJest = require("next/jest");
const createJestConfig = nextJest({ dir: "./" });

/** @type {import('jest').Config} */
const config = {
  testEnvironment: "jest-environment-jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/src/**/*.test.(ts|tsx)"],
  clearMocks: true,
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    "^@hindsight-os/ui$": "<rootDir>/../../packages/ui/src/index.ts",
    "^@hindsight-os/ui/testing/jsdom-shims$": "<rootDir>/../../packages/ui/src/testing/jsdom-shims.ts",
    "^@hindsight-os/shared$": "<rootDir>/../../packages/shared/src/index.ts",
    "^react-markdown$": "<rootDir>/__mocks__/react-markdown.cjs",
    "^remark-gfm$": "<rootDir>/__mocks__/remark-gfm.cjs",
  },
  transformIgnorePatterns: ["/node_modules/(?!(cmdk)/)"],
};

module.exports = createJestConfig(config);
