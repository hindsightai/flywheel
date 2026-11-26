/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "jest-environment-jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/test/**/*.test.(ts|tsx)"],
  // ts-jest runs under CommonJS; verbatimModuleSyntax is off here only because CJS output needs import elision.
  transform: {
    "^.+\\.tsx?$": ["ts-jest", { tsconfig: { module: "commonjs", jsx: "react-jsx", verbatimModuleSyntax: false } }],
  },
  moduleNameMapper: { "\\.css$": "<rootDir>/jest.css-stub.cjs" },
};
