#!/usr/bin/env node
// Runs the Playwright flow against a private server (:4810) and web app (:3210), so a running `pnpm dev` is untouched.
// Loads .env like pnpm dev, migrates the database, checks Hindsight when the real client is in use, then runs playwright.
import { spawnSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

loadDotEnv();
const base = withDefaults(process.env);
const serverPort = process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810";
const webPort = process.env.FLYWHEEL_E2E_WEB_PORT ?? "3210";
const mode = process.env.FLYWHEEL_HINDSIGHT_MODE ?? "real";
const env = {
  ...base,
  FLYWHEEL_E2E_SERVER_PORT: serverPort,
  FLYWHEEL_E2E_WEB_PORT: webPort,
  FLYWHEEL_SERVER_PORT: serverPort,
  FLYWHEEL_WEB_PORT: webPort,
  PORT: webPort,
  FLYWHEEL_API_URL: `http://localhost:${serverPort}`,
  FLYWHEEL_NEXT_DIST_DIR: ".next-e2e",
  FLYWHEEL_HINDSIGHT_MODE: mode,
  // The flow assigns a task to an agent and waits for its comment: the scheduler has to be running, and the harness
  // has to be the fake one (no CLI is installed on CI, and a local `claude` must never be spawned by the e2e run).
  FLYWHEEL_RUNTIME: "on",
  FLYWHEEL_FAKE_ADAPTER: "1",
  // The flow connects a tool and refreshes its catalog: the server serves both from the in-process stub connector,
  // so nothing on the machine or the network is reached and the catalog is the same on every run.
  FLYWHEEL_STUB_MCP: "1",
  // The flow stores a credential, and a vault with no instance key answers 503 rather than storing a value in the
  // clear. This one is the flow's own, written here rather than read from .env so a run can never touch the
  // operator's instance key — and it seals nothing but this database's rows.
  FLYWHEEL_SECRETS_KEY: "0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e",
};

function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: "inherit", env });
  if (result.error) console.error(`could not run ${cmd}: ${result.error.message}`);
  return result.status ?? 1;
}

if (mode === "real") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  let ok = false;
  try {
    ok = (await fetch(new URL("/health", env.FLYWHEEL_HINDSIGHT_URL), { signal: controller.signal })).ok;
  } catch {
    ok = false;
  } finally {
    clearTimeout(timer);
  }
  if (!ok) {
    console.error(`Hindsight is not reachable at ${env.FLYWHEEL_HINDSIGHT_URL}. Start it with \`flywheel start\`, or run the flow against the in-memory fake with FLYWHEEL_HINDSIGHT_MODE=fake pnpm e2e.`);
    process.exit(1);
  }
}

console.log(`▸ Migrating ${env.FLYWHEEL_DATABASE_URL}`);
if (run("node", ["scripts/db.mjs", "migrate"]) !== 0) process.exit(1);

console.log(`▸ Playwright: server :${serverPort}, web :${webPort}, Hindsight mode ${mode}`);
const playwright = (...args) => run("pnpm", ["--filter", "@hindsightai/web", "exec", "playwright", "test", ...args]);
// Focused runs use the caller's flags. A full run exercises both startup contracts
// in separate server processes because the server reads the workflow mode at boot.
if (process.argv.length > 2) process.exit(playwright(...process.argv.slice(2)));
env.FLYWHEEL_SINGLE_OWNER = "1";
const result = playwright("--grep-invert", "@staged-workflow");
if (result !== 0) process.exit(result);
env.FLYWHEEL_SINGLE_OWNER = "0";
process.exit(playwright("--grep", "@staged-workflow"));
