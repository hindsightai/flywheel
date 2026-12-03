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
    // The real packages, for a test that reads the parsed Markdown. It asks for them with
    // `jest.mock("react-markdown", () => jest.requireActual("react-markdown/actual"))`.
    "^react-markdown/actual$": "<rootDir>/node_modules/react-markdown/index.js",
    "^remark-gfm/actual$": "<rootDir>/node_modules/remark-gfm/index.js",
  },
  transformIgnorePatterns: ["/node_modules/(?!(cmdk)/)"],
};

/**
 * react-markdown, remark-gfm and the unified packages under them ship as ES modules only, so Jest transforms them.
 * Only a test that loads the real packages pays for it: every other test gets the stand-ins above.
 */
const MARKDOWN_PACKAGES = ["react-markdown", "remark-", "unified", "bail", "devlop", "is-plain-obj", "trough", "vfile", "unist-", "mdast-", "micromark", "decode-named", "character-", "hast-", "comma-separated", "property-information", "space-separated", "style-to", "estree-util", "html-url", "trim-lines", "ccount", "markdown-table", "longest-streak", "zwitch", "escape-string-regexp"];
const markdownPath = `/node_modules/\\.pnpm/(?:${MARKDOWN_PACKAGES.join("|")})[^/]*@`;

module.exports = async () => {
  const resolved = await createJestConfig(config)();
  resolved.transformIgnorePatterns = resolved.transformIgnorePatterns.map((pattern) => `^(?!.*${markdownPath})[\\s\\S]*?(?:${pattern})`);
  return resolved;
};
