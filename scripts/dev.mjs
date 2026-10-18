#!/usr/bin/env node
// One command for local development: Postgres (compose), Hindsight check, API server, web app.
import { spawn, execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// Minimal .env loader: KEY=value lines only, no quotes, no inline comments, no `export`.
// Values already present in the process environment win. hindsight-dev.sh sources the
// same file with bash, so keep .env to that simple dialect.
function loadDotEnv() {
  if (!existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadDotEnv();

const pgPort = process.env.HOS_PG_PORT ?? "5440";
const env = {
  HOS_SERVER_PORT: "4800",
  HOS_WEB_PORT: "3200",
  HOS_PG_PORT: pgPort,
  // Derived from HOS_PG_PORT so the two cannot drift; an explicit HOS_DATABASE_URL still wins.
  HOS_DATABASE_URL: `postgresql://hos:hos@localhost:${pgPort}/hindsight_os`,
  HOS_HINDSIGHT_URL: "http://localhost:8888",
  ...process.env,
};

function sh(cmd, opts = {}) {
  return execSync(cmd, { stdio: "inherit", env, ...opts });
}

console.log("▸ Starting Postgres (docker compose)");
try {
  sh("docker compose -f docker/compose.yaml up -d");
} catch {
  console.error("Could not start Postgres with docker compose. Is Docker running? (`docker info` should succeed.)");
  process.exit(1);
}

console.log("▸ Waiting for Postgres");
let ready = false;
for (let i = 0; i < 60 && !ready; i++) {
  try {
    sh("docker compose -f docker/compose.yaml exec -T postgres pg_isready -U hos -d postgres", { stdio: "ignore", timeout: 5000 });
    ready = true;
  } catch {
    await new Promise((r) => setTimeout(r, 1000));
  }
}
if (!ready) {
  console.error("Postgres did not become ready within 60 seconds. Check `docker compose -f docker/compose.yaml logs postgres`.");
  process.exit(1);
}

console.log("▸ Checking Hindsight");
sh("node scripts/check-hindsight.mjs");

console.log(`▸ Starting server on :${env.HOS_SERVER_PORT} and web on :${env.HOS_WEB_PORT}`);
// Each child leads its own process group so a signal reaches tsx/next grandchildren too.
function run(args, extraEnv = {}) {
  return spawn("pnpm", args, { stdio: "inherit", env: { ...env, ...extraEnv }, detached: true });
}
const children = [
  run(["--filter", "@hindsight-os/server", "dev"]),
  run(["--filter", "@hindsight-os/web", "dev"], { PORT: env.HOS_WEB_PORT }),
];

let stopping = false;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\n▸ Stopping (${signal})`);
  const exits = children.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    try { process.kill(-child.pid, "SIGINT"); } catch { resolve(); }
  }));
  const force = setTimeout(() => {
    for (const child of children) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
  }, 5000);
  await Promise.all(exits);
  clearTimeout(force);
  process.exit(0);
}
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
for (const child of children) {
  child.on("exit", (code) => { if (!stopping && code !== 0) { console.error(`▸ A dev process exited with code ${code}`); void stop("child-exit"); } });
}
