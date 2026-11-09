import { createRequire } from "node:module";

// One level up from this file's directory is the package root in both layouts: `src/` in the workspace, and `dist/`
// once esbuild has collapsed every module into dist/index.js. Each command reads the version from here rather than
// counting directories of its own.
const require = createRequire(import.meta.url);
const manifest = require("../package.json") as { name: string; version: string };

export const VERSION: string = manifest.version;

/** The name the registry knows the package by. Every `npm view` and `npm pack` call uses it. */
export const PACKAGE_NAME: string = manifest.name;

/** Negative when a is older than b. A pre-release (`-next.N`) is older than the same version without it. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    if (!/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/.test(v)) throw new Error(`Not a version: ${v}`);
    const [core, pre] = v.split("-", 2);
    const nums = core!.split(".").map(Number);
    const preNum = pre === undefined ? Number.POSITIVE_INFINITY : Number(pre.split(".").at(-1));
    return [...nums, preNum];
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}
