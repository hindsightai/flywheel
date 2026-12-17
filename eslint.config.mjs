import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactPlugin from "eslint-plugin-react";
import reactHooksPlugin from "eslint-plugin-react-hooks";

export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // House style for every source file, TypeScript or plain JavaScript.
    files: ["**/*.{ts,tsx,mjs,cjs,js}"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "warn",
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    plugins: {
      react: reactPlugin,
      "react-hooks": reactHooksPlugin,
    },
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      ...reactPlugin.configs.flat.recommended.rules,
      "@typescript-eslint/consistent-type-imports": "error",
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
    settings: { react: { version: "19.2" } },
  },
  {
    // Jest config and setup files run under CommonJS and need require().
    files: ["**/*.cjs", "**/jest.setup.ts"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    files: ["**/*.{mjs,cjs,js}"],
    languageOptions: { globals: { ...globals.node, ...globals.nodeBuiltin } },
  },
  {
    // A plugin's page runs in the browser, under its own CSP; the host never executes it.
    files: ["packages/plugin-examples/**/ui/*.js"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // The media toolkit is Python tools and the scripts its Chromium pages run. Its own tests cover it (test.sh).
    ignores: ["packages/media-toolkit/", "**/node_modules/", "**/dist/", "**/.next*/", "**/coverage/", ".superpowers/", ".worktrees/", ".claude/", "flywheel-docs/"],
  },
];
