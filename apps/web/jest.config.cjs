// Times render in the reader's own zone now (src/lib/format.ts), so a suite with expected strings like
// "Oct 19, 2026, 4:04 PM" needs a fixed clock or it passes only in the zone it was written in. Set before the
// environment is built so Intl picks it up.
process.env.TZ = "UTC";

const nextJest = require("next/jest");
const createJestConfig = nextJest({ dir: "./" });

/** @type {import('jest').Config} */
const config = {
  testEnvironment: "jest-environment-jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/test/**/*.test.(ts|tsx)"],
  clearMocks: true,
  // A test that types into a form takes more than the default 5 seconds when the whole suite runs on a busy runner.
  testTimeout: 20_000,
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    "^@test/(.*)$": "<rootDir>/test/support/$1",
    "^@hindsight-os/ui$": "<rootDir>/../../packages/ui/src/index.ts",
    "^@hindsight-os/ui/testing/jsdom-shims$": "<rootDir>/../../packages/ui/src/testing/jsdom-shims.ts",
    "^@hindsight-os/shared$": "<rootDir>/../../packages/shared/src/index.ts",
    "^react-markdown$": "<rootDir>/__mocks__/react-markdown.cjs",
    "^remark-gfm$": "<rootDir>/__mocks__/remark-gfm.cjs",
  },
  transformIgnorePatterns: ["/node_modules/(?!(cmdk)/)"],
};

module.exports = createJestConfig(config);
