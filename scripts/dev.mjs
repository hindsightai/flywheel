#!/usr/bin/env node
// One command for local development: Postgres (compose), Hindsight check, API server, web app.
import { spawn, execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

function loadDotEnv() {
  if (!existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadDotEnv();

const env = {
  HOS_SERVER_PORT: "4800",
  HOS_WEB_PORT: "3200",
  HOS_DATABASE_URL: "postgresql://hos:hos@localhost:5440/hindsight_os",
  HOS_HINDSIGHT_URL: "http://localhost:8888",
  ...process.env,
};

function run(cmd, args, opts = {}) {
  return spawn(cmd, args, { stdio: "inherit", env, ...opts });
}

console.log("▸ Starting Postgres (docker compose)");
execSync("docker compose -f docker/compose.yaml up -d", { stdio: "inherit" });

console.log("▸ Waiting for Postgres");
for (let i = 0; i < 60; i++) {
  try {
    execSync("docker compose -f docker/compose.yaml exec -T postgres pg_isready -U hos -d postgres", { stdio: "ignore" });
    break;
  } catch {
    if (i === 59) { console.error("Postgres did not become ready"); process.exit(1); }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

console.log("▸ Checking Hindsight");
execSync("node scripts/check-hindsight.mjs", { stdio: "inherit", env });

console.log(`▸ Starting server on :${env.HOS_SERVER_PORT} and web on :${env.HOS_WEB_PORT}`);
const server = run("pnpm", ["--filter", "@hindsight-os/server", "dev"]);
const web = run("pnpm", ["--filter", "@hindsight-os/web", "dev"], { env: { ...env, PORT: env.HOS_WEB_PORT } });

const stop = () => { server.kill("SIGINT"); web.kill("SIGINT"); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
