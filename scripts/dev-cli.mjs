#!/usr/bin/env node
// `pnpm dev` is `hindsight-os start --dev` with the repository .env loaded and a developer config written if none exists:
// one code path for the developer and the user. See docs/superpowers/plans/2026-10-19-p1-install-onboarding.md.
// Task 8 replaces scripts/dev.mjs with this file once `onboard` exists; until then `pnpm dev` is still the compose path.
import { spawnSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

loadDotEnv();
const env = withDefaults(process.env);
// Developers who still run the compose Postgres keep working: HOS_DATABASE_URL in .env selects it (see onboard --yes --dev).
// Starting is onboard's default; only `--no-start` exists as a flag (commander rejects a `--start` it never defined).
// `pnpm --filter … exec` rather than `run dev --`: pnpm forwards a literal `--` to the script, which commander rejects.
const result = spawnSync(
  "pnpm",
  ["--filter", "hindsight-os", "exec", "tsx", "src/index.ts", "onboard", "--yes", "--dev", "--no-service", "--no-browser"],
  { stdio: "inherit", env },
);
process.exit(result.status ?? 1);
