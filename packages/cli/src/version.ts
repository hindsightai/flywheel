import { createRequire } from "node:module";

// One level up from this file's directory is the package root in both layouts: `src/` in the workspace, and `dist/`
// once esbuild has collapsed every module into dist/index.js. Each command reads the version from here rather than
// counting directories of its own.
const require = createRequire(import.meta.url);
const manifest = require("../package.json") as { name: string; version: string };

export const VERSION: string = manifest.version;

/** The name the registry knows the package by. Every `npm view` and `npm pack` call uses it. */
export const PACKAGE_NAME: string = manifest.name;
