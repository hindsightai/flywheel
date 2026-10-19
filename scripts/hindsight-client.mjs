#!/usr/bin/env node
// Keeps the sibling Hindsight TypeScript client built. packages/hindsight-client depends on it through a pnpm
// `link:` (a symlink into ../hindsight/hindsight-clients/typescript, relative to this repository's parent), and
// that package resolves to its dist/, which the checkout does not commit. Its generated/ layer *is* committed
// upstream, so only tsup runs here; regenerating (after hindsight-docs/static/openapi.json changes) is a
// sub-project B step documented in the README.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadDotEnv } from "./env.mjs";

const CLONE_HINT = `packages/hindsight-client/package.json links @vectorize-io/hindsight-client from
../hindsight/hindsight-clients/typescript, relative to this repository's parent directory. Clone the sibling
checkout next to hindsight-os:

  git clone git@github.com:vectorize-io/hindsight.git ../hindsight

HOS_HINDSIGHT_SOURCE_DIR (default ../hindsight/hindsight-api-slim) must point into that same checkout.`;

/** The client directory: <checkout>/hindsight-clients/typescript, where <checkout> is the parent of HOS_HINDSIGHT_SOURCE_DIR. */
export function clientDir(env = process.env, cwd = process.cwd()) {
  const src = resolve(cwd, env.HOS_HINDSIGHT_SOURCE_DIR ?? "../hindsight/hindsight-api-slim");
  return join(dirname(src), "hindsight-clients", "typescript");
}

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const mtime = entry.isDirectory() ? newestMtime(path) : statSync(path).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

/**
 * "absent" (no package.json there), "ungenerated" (no generated/sdk.gen.ts), "missing" (no dist/),
 * "stale" (dist/ older than src/, generated/, or package.json), or "fresh".
 */
export function distState(dir) {
  if (!existsSync(join(dir, "package.json"))) return "absent";
  if (!existsSync(join(dir, "generated", "sdk.gen.ts"))) return "ungenerated";
  const entry = join(dir, "dist", "index.mjs");
  if (!existsSync(entry) || !existsSync(join(dir, "dist", "index.d.ts"))) return "missing";
  const built = statSync(entry).mtimeMs;
  const sources = Math.max(newestMtime(join(dir, "src")), newestMtime(join(dir, "generated")), statSync(join(dir, "package.json")).mtimeMs);
  return sources > built ? "stale" : "fresh";
}

function runNpm(args, cwd) {
  const result = spawnSync("npm", args, { cwd, stdio: "inherit" });
  if (result.error) console.error(`could not run npm: ${result.error.message}`);
  return result.status ?? 1;
}

/** Builds dist/ when it is missing or stale. `run(args, cwd)` is npm (injectable for tests) and returns the exit code. */
export function ensureBuilt(dir, { run = runNpm, log = console.log } = {}) {
  const state = distState(dir);
  if (state === "absent") throw new Error(`Hindsight TypeScript client not found at ${dir}.\n\n${CLONE_HINT}`);
  if (state === "ungenerated") {
    throw new Error(`${dir}/generated is missing. Run \`npm run generate\` there (it needs prettier on PATH) and retry.`);
  }
  if (state === "fresh") return { state, action: "none" };
  if (!existsSync(join(dir, "node_modules", ".bin", "tsup"))) {
    log(`▸ Installing the Hindsight client's build tools in ${dir}`);
    if (run(["install", "--no-audit", "--no-fund"], dir) !== 0) throw new Error(`npm install failed in ${dir}`);
  }
  log(`▸ Building the Hindsight TypeScript client (${state === "missing" ? "dist/ is missing" : "dist/ is older than its sources"})`);
  if (run(["run", "build"], dir) !== 0) throw new Error(`npm run build failed in ${dir}`);
  return { state, action: "built" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadDotEnv();
  try {
    const dir = clientDir();
    const { action } = ensureBuilt(dir);
    if (action === "none") console.log(`Hindsight TypeScript client is built: ${dir}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
