// Local, multi-process counterpart to verify-kubernetes.mjs. Creates and drops only its own generated DB.
import { createRequire } from "node:module";
import { closeSync, mkdirSync, mkdtempSync, openSync } from "node:fs";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { prepareBrowserRollout } from "./lib/verify-browser-rollout.mjs";
import { until, verifyTwoApis } from "./lib/verify-two-apis.mjs";

const cwd = fileURLToPath(new URL("../apps/server/", import.meta.url));
const requireServer = createRequire(join(cwd, "package.json"));
const admin = new URL(process.env.HOS_VERIFY_DATABASE_URL ?? "postgresql://hos:hos@127.0.0.1:5440/postgres");
if (!["localhost", "127.0.0.1", "[::1]"].includes(admin.hostname)) throw new Error("Use a disposable local Postgres server.");
const sql = requireServer("postgres")(admin.href, { max: 1 });
const database = "hos_roles_" + randomBytes(8).toString("hex");
const dir = mkdtempSync(join(tmpdir(), "hos-roles-"));
console.log("Runtime logs: " + dir);
const processes = new Set();
const ports = [];
for (let i = 0; i < 6; i++) {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  ports.push(socket.address().port);
  socket.close();
  await once(socket, "close");
}
const endpoint = n => "http://127.0.0.1:" + ports[n];
const databaseUrl = new URL(admin.href);
databaseUrl.pathname = "/" + database;
const secret = randomBytes(32).toString("hex");

function start(role, idx) {
  const output = openSync(join(dir, role + "-" + idx + ".log"), "a", 0o600);
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd, stdio: ["ignore", output, output],
    env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: "production", HOS_INSTANCE_DIR: dir,
      HOS_SERVER_PORT: String(ports[idx]), HOS_PROCESS_ROLE: role, HOS_DATABASE_URL: databaseUrl.href,
      HOS_HINDSIGHT_MODE: "fake", HOS_FAKE_ADAPTER: "1", HOS_SECRETS_KEY: secret,
      ...(process.env.HOS_VERIFY_BROWSER_RELAY_URL ? {
        HOS_BROWSER_RELAY_URL: process.env.HOS_VERIFY_BROWSER_RELAY_URL,
        HOS_BROWSER_RELAY_TOKEN: process.env.HOS_VERIFY_BROWSER_RELAY_TOKEN,
      } : {}),
      HOS_AGENT_API_URL: endpoint(2), HOS_PUBLIC_URL: endpoint(2),
      HOS_SHARED_ASSET_DIR: join(dir, "assets"), HOS_RUNTIME_TICK_MS: "10000" },
  });
  closeSync(output);
  processes.add(child);
  child.once("exit", () => processes.delete(child));
  return child;
}
async function ready(role, idx) {
  const child = start(role, idx);
  await until(role + " listener", async () => {
    if (child.exitCode !== null || child.signalCode) throw new Error(role + " exited; see " + dir);
    try { return (await fetch(endpoint(idx) + "/api/v1/health", { signal: AbortSignal.timeout(5000) })).ok; }
    catch { return false; }
  });
  return child;
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode) return;
  const stopped = once(child, "exit");
  child.kill("SIGTERM");
  const kill = setTimeout(() => child.kill("SIGKILL"), 10000);
  try { await stopped; } finally { clearTimeout(kill); }
}

let created = false;
try {
  await sql.unsafe('CREATE DATABASE "' + database + '"');
  created = true;
  mkdirSync(join(dir, "assets"));
  const migrate = start("migrate", 0);
  const expired = setTimeout(() => migrate.kill("SIGKILL"), 120000);
  try {
    const [status] = await once(migrate, "exit");
    if (status !== 0) throw new Error("Migration failed; see " + dir);
  } finally { clearTimeout(expired); }
  const [first] = await Promise.all([ready("api", 1), ready("api", 2)]);
  await Promise.all([ready("scheduler", 3), ready("worker", 4)]);
  const checkBrowser = process.env.HOS_VERIFY_BROWSER_RELAY_URL
    ? await prepareBrowserRollout(endpoint(1), endpoint(2)) : undefined;
  await verifyTwoApis(endpoint(1), endpoint(2), async () => {
    await stop(first);
    await ready("api", 1);
    if (checkBrowser) await checkBrowser(endpoint(1));
    return endpoint(1);
  }, () => ready("worker", 5));
} finally {
  await Promise.all([...processes].map(stop));
  if (created) await sql.unsafe('DROP DATABASE "' + database + '" WITH (FORCE)');
  await sql.end();
}
