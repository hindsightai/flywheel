#!/usr/bin/env node
// `pnpm dev` is `flywheel start --dev` with the repository .env loaded and a developer config written if none exists:
// one code path for the developer and the user. See docs/superpowers/archive/plans/2026-10-19-p1-install-onboarding.md.
import { spawnSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

loadDotEnv();
const env = withDefaults(process.env);
// withDefaults names the compose Postgres for every script that needs one; `pnpm dev` passes it on only when the
// developer actually asked for it, so a fresh checkout starts on the embedded cluster with no Docker at all.
if (!process.env.FLYWHEEL_DATABASE_URL) delete env.FLYWHEEL_DATABASE_URL;
// Developers who still run the compose Postgres keep working: FLYWHEEL_DATABASE_URL in .env selects it; with the line
// absent the embedded cluster under ~/.flywheel/dev/ is used instead, and `pnpm db:up` is no longer needed.
// Starting is onboard's default; only `--no-start` exists as a flag (commander rejects a `--start` it never defined).
// `pnpm --filter … exec` rather than `run dev --`: pnpm forwards a literal `--` to the script, which commander rejects.
const result = spawnSync(
  "pnpm",
  ["--filter", "@hindsightai/flywheel", "exec", "tsx", "src/index.ts", "onboard", "--yes", "--dev", "--no-service", "--no-browser"],
  { stdio: "inherit", env },
);
process.exit(result.status ?? 1);
