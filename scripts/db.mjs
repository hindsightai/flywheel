#!/usr/bin/env node
// Runs a packages/db command with the same environment pnpm dev uses (.env plus defaults).
import { spawnSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

const command = process.argv[2] ?? "migrate";
if (!["migrate", "seed"].includes(command)) {
  console.error(`usage: node scripts/db.mjs <migrate|seed> (got "${command}")`);
  process.exit(2);
}
loadDotEnv();
const result = spawnSync("pnpm", ["--filter", "@hindsight-os/db", "run", command], { stdio: "inherit", env: withDefaults(process.env) });
process.exit(result.status ?? 1);
