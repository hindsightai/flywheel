import { createRequire } from "node:module";

// One level up from this file's directory is the package root in both layouts: `src/` in the workspace, and `dist/`
// once esbuild has collapsed every module into dist/index.js. Each command reads the version from here rather than
// counting directories of its own.
const require = createRequire(import.meta.url);

export const VERSION: string = (require("../package.json") as { version: string }).version;
