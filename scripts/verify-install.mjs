#!/usr/bin/env node
// The scripted install, taken the way a stranger takes it: `npm pack` the CLI, `npm install` that tarball into an
// empty directory (what `npx @hindsightai/flywheel` does), then `onboard` and `start` under a clean FLYWHEEL_HOME, then the four
// calls that create an organization, an agent and a task, and finally the assertions: the web app answers and one run
// completed. Nothing from this checkout is on the path the installed program takes, so a packaging mistake — a file left out of `files`, a lifecycle script the installer skipped, a
// version that cannot be read — fails here rather than on someone's machine.
//
// CI runs it on every push to main; run it yourself before tagging a release:
//   pnpm verify:install          # pnpm build first, then this
//   node scripts/verify-install.mjs [--home <dir>] [--harness fake|claude_local|codex_local] [--keep] [--managed] [--tarball <file>] [--upgrade]
//
// `--tarball` installs that file in place of a new `npm pack`. The release workflow uses it to verify the tarball it
// then publishes.
//
// `--upgrade` then tests `update` and `rollback` on the managed copy. It builds two more tarballs from the installed
// one, with higher versions and one new migration. The second of them has a server that exits at start. It asserts
// that a good update keeps the data and applies the migration, that a bad update rolls back by itself, and that
// `rollback` returns to the first version with the data of its backup. No service manager runs the instance: the
// commands get `--restart-command`, and HOME is a directory in the work directory, so the real services and the real
// `~/.pg0` of this machine are never touched.
//
// The memory service and the coding agent are the two things a verification must not need: with the default
// `--harness fake` the memory client is the in-memory one (no multi-gigabyte download) and agents run on the test
// adapter, which calls the agent API over HTTP exactly as a real coding agent does. Everything else — the embedded
// Postgres, the migrations, the secrets key, the bundled API server, the bundled web app, the scheduler — is the
// real thing.
import { verifyAccessProxy } from "./verify-access-proxy.mjs";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function parseArgs(argv) {
  const out = { home: mkdtempSync(join(tmpdir(), "flywheel-verify-")), harness: "fake", keep: false, managed: false, tarball: null, upgrade: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--home") out.home = argv[++i];
    else if (argv[i] === "--harness") out.harness = argv[++i];
    else if (argv[i] === "--keep") out.keep = true;
    else if (argv[i] === "--managed") out.managed = true;
    else if (argv[i] === "--tarball") out.tarball = argv[++i];
    else if (argv[i] === "--upgrade") out.upgrade = true;
  }
  // `update` and `rollback` move the managed copy, so the upgrade test starts from it.
  if (out.upgrade) out.managed = true;
  return out;
}

/** A version `step` releases after `version`: the patch counts up, or the pre-release number of a `-next.N` version. */
export function higherVersion(version, step) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-next\.(\d+))?$/.exec(version);
  if (!match) throw new Error(`Not a release version: ${version}`);
  const [, major, minor, patch, next] = match;
  if (next !== undefined) return `${major}.${minor}.${patch}-next.${Number(next) + step}`;
  return `${major}.${minor}.${Number(patch) + step}`;
}

/** The table that the upgrade migration adds. It holds no rows. Its presence says which schema the database has. */
export const UPGRADE_TABLE = "flywheel.verify_upgrade";

/**
 * The migration that the upgrade test adds to a built tarball, and the journal with its entry. The migrator applies an
 * entry whose `when` is newer than the newest applied one, so the entry is one millisecond after the last. The
 * statement only adds a table, so the migration rule accepts it.
 */
export function upgradeMigration(journal) {
  const last = journal.entries.at(-1);
  const idx = last.idx + 1;
  const tag = `${String(idx).padStart(4, "0")}_verify_upgrade`;
  const [schema, table] = UPGRADE_TABLE.split(".");
  const sql = `CREATE TABLE IF NOT EXISTS "${schema}"."${table}" ("id" integer);\n`;
  return { tag, sql, journal: { ...journal, entries: [...journal.entries, { idx, version: last.version, when: last.when + 1, tag, breakpoints: true }] } };
}

/** The package.json of a built tarball with another version, and release notes that name it. */
export function variantManifest(text, version) {
  return `${JSON.stringify({ ...JSON.parse(text), version, releaseNotes: [`The upgrade test built ${version}.`] }, null, 2)}\n`;
}

/**
 * The command that `update` and `rollback` run to start the instance, as a service manager would. It starts the shim
 * in the background and returns. The output goes to `log`, so nothing holds the caller's pipes open.
 */
export function restartCommandFor(cli, log) {
  const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
  return `nohup ${quote(cli)} start --foreground >> ${quote(log)} 2>&1 < /dev/null &`;
}

/** The organization, the task and the run that the test created are still there. `when` names the step for the message. */
export function assertDataRemains({ company, tasks, runs }, kept, when) {
  if (company?.id !== kept.companyId) throw new Error(`The organization ${kept.companyId} is gone ${when}`);
  if (!tasks.some((t) => t.id === kept.taskId)) throw new Error(`The task ${kept.taskId} is gone ${when}`);
  if (!runs.some((r) => r.id === kept.runId)) throw new Error(`The run ${kept.runId} is gone ${when}`);
}

/**
 * The whole promise of the install, in three lines: an agent hired and active, a task assigned to it, and proof the
 * agent ran. The run is the one the assignment woke.
 */
export function assertOutcome({ agents, tasks, runs, taskId }) {
  const agent = agents.find((a) => a.status === "active");
  if (!agent) throw new Error("No active agent was created");
  if (!tasks.some((t) => t.id === taskId)) throw new Error("The agent's task was not created");
  if (!runs.some((r) => r.status === "completed")) throw new Error("No completed run for the agent within the wait");
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const say = (line) => console.log(`▸ ${line}`);

function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw new Error(`could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} exited ${result.status ?? "on a signal"}`);
}

/**
 * npm, not pnpm: this is the installer `npx` uses, and it is the one that runs the lifecycle scripts the embedded
 * Postgres binaries need (their shared libraries are shipped under versioned names only and a `postinstall`
 * recreates the names the binaries load).
 * With `given`, it installs that tarball and packs nothing.
 */
function installFromTarball(packDir, installDir, given, globalInstall) {
  let tarballPath = given ? resolve(given) : null;
  if (tarballPath && !existsSync(tarballPath)) throw new Error(`The tarball ${tarballPath} does not exist`);
  if (!tarballPath) {
    const cliDir = join(root, "packages/cli");
    if (!existsSync(join(cliDir, "dist/index.js"))) throw new Error("packages/cli/dist is missing: run `pnpm build` first.");
    mkdirSync(packDir, { recursive: true });
    run("npm", ["pack", "--pack-destination", packDir], { cwd: cliDir });
    const tarball = readdirSync(packDir).find((f) => f.endsWith(".tgz"));
    if (!tarball) throw new Error(`npm pack produced no tarball in ${packDir}`);
    tarballPath = join(packDir, tarball);
  }
  mkdirSync(installDir, { recursive: true });
  // The upgrade check starts from a global install. The ordinary smoke test uses a local install like npx.
  const installArgs = globalInstall ? ["--global", "--prefix", installDir] : [];
  run("npm", ["install", ...installArgs, "--no-audit", "--no-fund", tarballPath], { cwd: installDir });
  const bin = join(installDir, globalInstall ? "bin" : "node_modules/.bin", "flywheel");
  if (!existsSync(bin)) throw new Error("the installed package exposes no flywheel command");
  if ((statSync(bin).mode & 0o111) === 0) throw new Error(`${bin} is not executable`);
  return { cli: bin, tarball: tarballPath };
}

/**
 * A copy of `tarball` with another version and the upgrade migration. With `serverExits`, its server exits at start,
 * so an update to it must roll back. Returns the path of the new tarball in `outDir`.
 */
function buildVariant(tarball, outDir, { version, serverExits = false }) {
  mkdirSync(outDir, { recursive: true });
  const dir = mkdtempSync(join(outDir, "build-"));
  run("tar", ["-xzf", tarball, "-C", dir]);
  const pkg = join(dir, "package");
  writeFileSync(join(pkg, "package.json"), variantManifest(readFileSync(join(pkg, "package.json"), "utf8"), version));
  const migrations = join(pkg, "dist", "migrations");
  const journalFile = join(migrations, "meta", "_journal.json");
  const migration = upgradeMigration(JSON.parse(readFileSync(journalFile, "utf8")));
  writeFileSync(join(migrations, `${migration.tag}.sql`), migration.sql);
  writeFileSync(journalFile, `${JSON.stringify(migration.journal, null, 2)}\n`);
  if (serverExits) writeFileSync(join(pkg, "dist", "server.js"), "// The upgrade test: this server exits at start.\nprocess.exit(1);\n");
  const packed = spawnSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", outDir], { cwd: pkg, encoding: "utf8" });
  if (packed.status !== 0) throw new Error(`npm pack of ${version} exited ${packed.status}: ${packed.stderr}`);
  const filename = JSON.parse(packed.stdout.slice(packed.stdout.search(/^\[/m)))[0]?.filename;
  if (!filename || !existsSync(join(outDir, filename))) throw new Error(`npm pack of ${version} produced no tarball`);
  rmSync(dir, { recursive: true, force: true });
  return join(outDir, filename);
}

/** The pid in the supervisor's pid file when that process is alive, else null. */
function livePid(pidFile) {
  try {
    const pid = Number.parseInt(readFileSync(pidFile, "utf8"), 10);
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

/** Says why an instance that no child handle tracks is gone: it ran and stopped, or it never wrote its pid file. */
function pidGone(pidFile, graceMs = 60_000) {
  const started = Date.now();
  let seen = false;
  return () => {
    if (livePid(pidFile) !== null) {
      seen = true;
      return null;
    }
    if (seen) return "the instance stopped";
    return Date.now() - started > graceMs ? "the instance did not start" : null;
  };
}

/** Stops the supervisor in the pid file the way a service manager does, with SIGTERM, and with SIGKILL after 60 seconds. */
async function stopPid(pidFile) {
  const pid = livePid(pidFile);
  if (pid === null) return;
  process.kill(pid, "SIGTERM");
  const deadline = Date.now() + 60_000;
  while (livePid(pidFile) === pid && Date.now() < deadline) await new Promise((r) => setTimeout(r, 500));
  if (livePid(pidFile) === pid) process.kill(pid, "SIGKILL");
}

/** A harness starts the agents' tools the way the server's `agentMcpSpec` says: Node runs the bundle. This asks it to answer `initialize`. */
function assertAgentToolsStart(bundle) {
  const request = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "verify-install", version: "0" } } };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bundle], {
      env: { ...process.env, FLYWHEEL_API_URL: "http://127.0.0.1:9", FLYWHEEL_API_KEY: "verify", FLYWHEEL_COMPANY_ID: "verify", FLYWHEEL_AGENT_ID: "verify", FLYWHEEL_AGENT_CLAIMS: "" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`the agents' tool server did not answer initialize: ${err.slice(0, 500)}`));
    }, 15_000);
    child.stderr.on("data", (chunk) => (err += chunk));
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (!out.includes('"serverInfo"')) return;
      clearTimeout(timer);
      child.kill("SIGTERM");
      resolve();
    });
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });
}

// The upgrade and offline catalog instances have independent credentials.
const instanceTokens = new Map();
function installedConfig(home) {
  const dir = join(home, "default");
  const config = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  const token = parseEnv(readFileSync(join(dir, ".env"), "utf8")).FLYWHEEL_ACCESS_TOKEN;
  if (!token) throw new Error("Onboarding did not generate an access token");
  instanceTokens.set(config.server.port, token);
  return config;
}

async function api(port, method, path, body) {
  const request = () =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "x-flywheel-access-token": instanceTokens.get(port), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  let res;
  try {
    res = await request();
  } catch {
    // fetch keeps the connection to the server open. After a restart that connection is closed, and the first
    // request on it fails. The second request opens a new connection.
    await new Promise((r) => setTimeout(r, 500));
    res = await request();
  }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? undefined : res.json();
}

/** Waits until `check` passes. `gone` says why the instance is gone, so the wait ends at once. */
async function waitUntil(check, ms, label, gone) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const reason = gone?.();
    if (reason) throw new Error(`${reason} while waiting for ${label}`);
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function verifyPackedTeamInstalls(port, cli, env) {
  // Parse the packed manifests with the authoring workspace's YAML reader. The installed server
  // independently discovers and validates these same files, including their shared-library pins.
  const { parse } = createRequire(join(root, "packages/skills-catalog/package.json"))("yaml");
  const directories = (path) => readdirSync(path, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  const manifests = (directory) => directories(directory).flatMap(publisher =>
    directories(join(directory, publisher)).flatMap(entry => {
      const file = join(directory, publisher, entry, "catalog-entry.yaml");
      return existsSync(file) ? [parse(readFileSync(file, "utf8"))] : [];
    }));
  const teamReleases = manifests(join(dirname(realpathSync(cli)), "entries"));
  const identities = (items) => items.map(release => release.id + "@" + release.version).sort();
  const expected = identities(manifests(join(root, "packages/skills-catalog/entries")));
  if (JSON.stringify(identities(teamReleases)) !== JSON.stringify(expected)) throw new Error("Published catalog releases differ from source");
  const pilot = "hindsight/answer-support-tickets";
  if (!teamReleases.some(release => release.id === pilot)) throw new Error("Support package is absent");
  const catalogCli = (argv) => {
    const result = spawnSync(process.execPath, [cli, "catalog", ...argv], { env, encoding: "utf8" });
    if (result.status !== 0) throw new Error("Installed catalog CLI failed: " + result.stderr);
    return JSON.parse(result.stdout);
  };
  for (const [index, release] of teamReleases.entries()) {
    const releaseId = release.id + "@" + release.version;
    const org = await api(port, "POST", "/api/v1/companies", { name: "Verify " + release.id, slug: "verify-packed-team-" + index });
    const request = { releaseId, companyId: org.id };
    const preview = await api(port, "POST", "/api/v1/solutions/preview", request);
    let installed;
    if (release.id === pilot) {
      const args = [releaseId, "--organization", org.id];
      const selected = catalogCli(["preview", ...args]);
      if (selected.downloads.length) throw new Error("Support install requests software downloads");
      const apply = ["apply", ...args, "--digest", selected.digest, "--request-key", "support-pilot"];
      installed = catalogCli(apply);
      if (catalogCli(apply).teamId !== installed.teamId) throw new Error("Lost-response retry created another team");
      const scratch = await api(port, "POST", `/api/v1/companies/${org.id}/teams`, { name: "Review desk", slug: "review-desk" });
      const attachArgs = [...args, "--team", scratch.id];
      const attachPreview = catalogCli(["preview", ...attachArgs]);
      const attached = catalogCli(["apply", ...attachArgs, "--digest", attachPreview.digest, "--request-key", "scratch-pilot"]);
      if (attached.teamId !== scratch.id) throw new Error("Package attachment changed the existing team's ID");
    } else {
      installed = await api(port, "POST", "/api/v1/solutions/apply", {
        ...request, previewDigest: preview.digest, requestKey: "packed-catalog-install",
        input: { want: "Review incoming work and report what needs attention." },
      });
    }
    if (!installed.teamId || !installed.businessFunctionId) throw new Error("Incomplete packaged install: " + releaseId);
  }
  say(teamReleases.length + " packed team releases installed, including a retried support-only CLI installation");
}

/** Materialize the packed catalog without dispatching external work or target downloads.
 * Keep these installations out of the support instance whose upgrade and rollback we verify. */
async function verifyCatalogOffline(workDir, cli, baseEnv) {
  const env = { ...baseEnv, FLYWHEEL_HOME: join(workDir, "catalog-instance"), FLYWHEEL_RUNTIME: "off", FLYWHEEL_HINDSIGHT_MODE: "fake" };
  run(process.execPath, [cli, "onboard", "--yes", "--no-service", "--no-browser", "--no-start"], { env });
  const config = installedConfig(env.FLYWHEEL_HOME);
  // Onboard records the next free ports when the primary instance already occupies the hints.
  // Clear the hints before start so childEnv uses those resolved config values.
  for (const key of ["FLYWHEEL_SERVER_PORT", "FLYWHEEL_WEB_PORT", "FLYWHEEL_PG_PORT", "FLYWHEEL_HINDSIGHT_PORT"]) delete env[key];
  const child = spawn(process.execPath, [cli, "start", "--foreground"], {env,stdio:"inherit"});
  try {
    await waitUntil(async () => (await fetch(`http://127.0.0.1:${config.server.port}/api/v1/health`)).ok,
      120_000, "the offline catalog API", () => child.exitCode === null ? null : "The catalog instance stopped");
    await verifyPackedTeamInstalls(config.server.port, cli, env);
  } finally { await stopChild(child); }
}

async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const force = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.once("exit", () => { clearTimeout(force); resolve(); });
    child.kill("SIGTERM");
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fake = args.harness === "fake";
  const workDir = mkdtempSync(join(tmpdir(), "flywheel-verify-pkg-"));
  // Ports well away from anything a developer runs; `onboard` moves up from each one if it is taken and records what
  // it chose, which is what this script then reads rather than assuming.
  const env = {
    ...process.env,
    FLYWHEEL_HOME: args.home,
    FLYWHEEL_INSTANCE: "default",
    // The supervisor runs the bundled server with NODE_ENV=production, where the test adapter is registered only
    // when it is asked for by name.
    FLYWHEEL_FAKE_ADAPTER: "1",
    FLYWHEEL_HINDSIGHT_MODE: fake ? "fake" : (process.env.FLYWHEEL_HINDSIGHT_MODE ?? "real"),
    FLYWHEEL_SERVER_PORT: process.env.FLYWHEEL_VERIFY_SERVER_PORT ?? "4890",
    FLYWHEEL_WEB_PORT: process.env.FLYWHEEL_VERIFY_WEB_PORT ?? "3290",
    FLYWHEEL_PG_PORT: process.env.FLYWHEEL_VERIFY_PG_PORT ?? "54390",
    FLYWHEEL_HINDSIGHT_PORT: process.env.FLYWHEEL_VERIFY_HINDSIGHT_PORT ?? "8890",
  };
  // Whatever this machine's shell says about databases, memory services, and web ports is none of this install's
  // business: a verification that adopted them would not be verifying an install.
  for (const key of ["FLYWHEEL_DATABASE_URL", "FLYWHEEL_HINDSIGHT_URL", "FLYWHEEL_HINDSIGHT_API_KEY", "FLYWHEEL_API_URL", "FLYWHEEL_PUBLIC_URL", "PORT", "HOSTNAME"]) delete env[key];
  {
    // Onboarding writes shell startup files. Update and rollback read HOME for the service definitions and ~/.pg0. A HOME of its own keeps this machine's
    // services and data out of reach. npm keeps its cache in HOME, so the real cache stays in use.
    const cache = spawnSync("npm", ["config", "get", "cache"], { encoding: "utf8", env }).stdout.trim();
    env.HOME = join(workDir, "home");
    mkdirSync(env.HOME, { recursive: true });
    if (cache) env.npm_config_cache = cache;
  }

  say(`packing and installing the CLI into ${workDir}`);
  const { cli, tarball } = installFromTarball(join(workDir, "pack"), join(workDir, "install"), args.tarball, args.upgrade);
  const version = spawnSync(cli, ["--version"], { encoding: "utf8", env });
  const expected = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).version;
  if (version.stdout.trim() !== expected) throw new Error(`the installed command reports version "${version.stdout.trim()}", not ${expected}`);
  say(`installed flywheel ${expected}`);
  await verifyAccessProxy(join(dirname(realpathSync(cli)), "web/apps/web/server.js"));

  say(`onboard --yes into ${args.home}`);
  run(process.execPath, [cli, "onboard", "--yes", "--no-service", "--no-browser", "--no-start"], { env });
  if (existsSync(join(args.home, "default", "media"))) throw new Error("Onboarding created a media installation before selecting a package");
  const config = installedConfig(args.home);
  if (fake && config.hindsight.mode !== "fake") throw new Error(`onboard wrote hindsight.mode "${config.hindsight.mode}" with FLYWHEEL_HINDSIGHT_MODE=fake`);
  const port = config.server.port;
  const webUrl = `http://127.0.0.1:${config.web.port}`;

  // A background service runs the managed copy under <home>/lib/<version>, with no npm install beside it. --managed
  // starts that copy, so anything the copy leaves out fails here.
  let command = process.execPath;
  let startArgs = [cli, "start"];
  if (args.managed) {
    say("the managed copy");
    command = join(args.home, "bin", "flywheel");
    startArgs = ["start"];
  }
  const instanceDir = join(args.home, "default");
  const pidFile = join(instanceDir, "run", "supervisor.pid");
  say("start");
  // The upgrade test starts the instance with the same command that update and rollback get, so no child handle of
  // this script outlives a restart.
  let child = null;
  let restart = null;
  let gone;
  if (args.upgrade) {
    mkdirSync(join(instanceDir, "logs"), { recursive: true });
    restart = restartCommandFor(command, join(instanceDir, "logs", "verify-start.log"));
    run("sh", ["-c", restart], { env });
    gone = pidGone(pidFile);
  } else {
    child = spawn(command, startArgs, { stdio: "inherit", env });
    gone = () => (child.exitCode !== null ? `the instance stopped (exit ${child.exitCode})` : null);
  }
  try {
    // The first start initialises a PostgreSQL cluster, applies every migration, and starts two Node servers; with a
    // real memory service it also resolves several gigabytes of wheels, which is what the long wait is for.
    await waitUntil(async () => (await fetch(`http://127.0.0.1:${port}/api/v1/health`)).status === 200, 20 * 60 * 1000, "the API", gone);
    // The wizard's own first screen, from the bundled web app. The API answers before the web child is even
    // spawned, so this waits rather than asking once. A redirect is an answer: the page settles the visitor's
    // language before it renders, so what matters is that it is served and does not fail.
    await waitUntil(async () => {
      await fetch(webUrl, { redirect: "manual" });
      return true;
    }, 5 * 60 * 1000, "the web app", gone);
    const login = new URL(webUrl);
    login.searchParams.set("token", instanceTokens.get(port));
    const access = await fetch(login, { redirect: "manual" });
    const cookie = access.headers.get("set-cookie")?.split(";")[0];
    if (access.status !== 303 || !cookie) throw new Error("The installed web app did not issue an access cookie");
    const page = await fetch(webUrl, { redirect: "manual", headers: { cookie } });
    if (page.status >= 400) throw new Error(`the web app answered ${page.status} at ${webUrl}`);
    say(`the web app answers at ${webUrl} (${page.status})`);

    say("the agents' tool server, as a harness starts it");
    await assertAgentToolsStart(join(dirname(realpathSync(cli)), "agent-mcp.js"));
    say("ok: the tool server answered");

    say("a company, an agent, and one task");
    const company = await api(port, "POST", "/api/v1/companies", { name: "Verify Co", slug: "verify-co" });
    const harnesses = await api(port, "GET", `/api/v1/instance/harnesses?companyId=${company.id}`);
    const kind = fake ? (harnesses.recommended ?? "fake") : args.harness;
    const chosen = harnesses.items.find((h) => h.kind === kind);
    if (!chosen?.adapter) throw new Error(`this instance cannot run an agent on ${kind}`);
    const agent = await api(port, "POST", `/api/v1/companies/${company.id}/agents`, { role: "general", name: "Verifier", harness: { kind } });
    // Assigning a task wakes the agent, which is the one path every install has to prove.
    const task = await api(port, "POST", `/api/v1/companies/${company.id}/tasks`, {
      title: "Say hello",
      description: "Reply on this task with one sentence, then mark it done.",
      assignee: { kind: "agent", id: agent.id },
    });
    say(`agent ${agent.id} on ${kind}, task ${task.identifier}; waiting for a run`);
    await waitUntil(
      async () => (await api(port, "GET", `/api/v1/companies/${company.id}/tasks/${task.id}/runs`)).items.some((r) => r.status === "completed"),
      5 * 60 * 1000,
      "a completed run",
      gone,
    );
    const [agents, tasks, runs] = await Promise.all([
      api(port, "GET", `/api/v1/companies/${company.id}/agents`).then((r) => r.items),
      api(port, "GET", `/api/v1/companies/${company.id}/tasks`).then((r) => r.items),
      api(port, "GET", `/api/v1/companies/${company.id}/tasks/${task.id}/runs`).then((r) => r.items),
    ]);
    assertOutcome({ agents, tasks, runs, taskId: task.id });
    say("ok: an agent hired, a task assigned, one run completed");

    // A catalog install reads the skills and solutions from disk, so this fails when the package does not carry them.
    say("a catalog entry, from the shipped files");
    const entries = await api(port, "GET", "/api/v1/solutions");
    const entry = (entries.items ?? entries).find((item) => item.key === "answer-support-tickets");
    if (!entry) throw new Error("the catalog does not list answer-support-tickets");
    const catalogOrganization = await api(port, "POST", "/api/v1/companies", { name: "Verify Catalog", slug: "verify-catalog" });
    const support = await api(port, "POST", `/api/v1/companies/${catalogOrganization.id}/solutions/answer-support-tickets/instantiate`, { name: "Verify catalog entry", variables: {} });
    const scope = {companyId:catalogOrganization.id, functionId:support.businessFunctionId};
    const installation = await api(port, "POST", "/api/v1/solutions/installation", scope);
    if (!installation.revisionId || installation.teamId !== support.teamId) throw new Error("Support install has no active package revision");
    say("ok: a catalog entry installed");
    await verifyCatalogOffline(workDir, cli, env);
    // Exercise the offline migration CLI from the installed copy, where catalog assets and migrations are bundled.
    const inventory = spawnSync(command, [...(args.managed ? [] : [cli]), "--instance", "default", "work-model", "inventory",
      "--organization", catalogOrganization.id], { env, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    if (inventory.error || inventory.status !== 0) throw new Error(`The installed work-model command failed: ${inventory.error?.message ?? inventory.stderr}`);
    const report = JSON.parse(inventory.stdout);
    if (report.companyId !== catalogOrganization.id || report.mode !== "inventory" || !Array.isArray(report.manifest?.deliverable_types) || !report.digest)
      throw new Error("The packaged work-model command returned an incomplete inventory.");
    say("ok: work-model inventoried the installed function");

    if (args.upgrade) {
      const runId = runs.find((r) => r.status === "completed").id;
      await verifyUpgrade({ env, workDir, tarball, globalCli: cli, shim: command, restart, port, dbPort: config.database.port, version: expected, support: {scope, teamId:support.teamId, revisionId:installation.revisionId}, kept: { companyId: company.id, taskId: task.id, runId } });
      if (existsSync(join(instanceDir, "media")) || existsSync(join(instanceDir, "packages/environments"))) throw new Error("Support-only update installed media software");
    }
  } finally {
    if (child) await stopChild(child);
    else await stopPid(pidFile);
    if (args.keep) say(`kept ${args.home} and ${workDir}`);
    else for (const dir of [args.home, workDir]) rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether the table of the upgrade migration exists. The test reads the embedded database directly. */
async function upgradeTableExists(dbPort) {
  // The CLI package has the client as a development dependency, so this needs nothing new.
  const postgres = createRequire(join(root, "packages/cli/package.json"))("postgres");
  const sql = postgres(`postgresql://flywheel:flywheel@127.0.0.1:${dbPort}/flywheel`, { max: 1, onnotice: () => {} });
  try {
    const [row] = await sql`select to_regclass(${UPGRADE_TABLE}) is not null as present`;
    return row.present;
  } finally {
    await sql.end({ timeout: 2 });
  }
}

/** The shim and the server both report `version`. */
async function assertRunning(o, version) {
  const shim = spawnSync(o.shim, ["--version"], { encoding: "utf8", env: o.env }).stdout.trim();
  if (shim !== version) throw new Error(`The shim runs ${shim}. It should run ${version}`);
  const info = await api(o.port, "GET", "/api/v1/instance");
  if (info.version !== version) throw new Error(`The server reports ${info.version}. It should report ${version}`);
  return info;
}

/** The organization, the task and the run, read from the API. */
async function assertKept(o, when) {
  const { companyId, taskId } = o.kept;
  const [company, tasks, runs] = await Promise.all([
    api(o.port, "GET", `/api/v1/companies/${companyId}`).catch(() => null),
    api(o.port, "GET", `/api/v1/companies/${companyId}/tasks`).then((r) => r.items),
    api(o.port, "GET", `/api/v1/companies/${companyId}/tasks/${taskId}/runs`).then((r) => r.items),
  ]);
  assertDataRemains({ company, tasks, runs }, o.kept, when);
  const support = await api(o.port, "POST", "/api/v1/solutions/installation", o.support.scope);
  if (support.teamId !== o.support.teamId || support.revisionId !== o.support.revisionId || support.provisioning.length)
    throw new Error("The support team or its package installation changed " + when);
}

async function assertDrainEnded(o, when) {
  const drain = await api(o.port, "GET", "/api/v1/instance/task-drain");
  if (drain.draining) throw new Error(`New work still waits ${when}: the drain did not end`);
}

/**
 * A good update, a bad update and a rollback, on the instance that `main` started and gave data. Upgrade from the global npm
 * command, then exercise the managed shim selected by that upgrade.
 */
async function verifyUpgrade(o) {
  const good = higherVersion(o.version, 1);
  const bad = higherVersion(o.version, 2);
  say(`building ${good} with one new migration, and ${bad}, whose server exits at start`);
  const variants = join(o.workDir, "variants");
  const goodTarball = buildVariant(o.tarball, variants, { version: good });
  const badTarball = buildVariant(o.tarball, variants, { version: bad, serverExits: true });
  const cli = (entry, ...args) => spawnSync(entry, [...args, "--yes", "--restart-command", o.restart], { stdio: "inherit", env: o.env }).status;

  say(`update from ${o.version} to ${good}`);
  const updated = cli(o.globalCli, "update", "--from-tarball", goodTarball);
  if (updated !== 0) throw new Error(`The update to ${good} exited ${updated}`);
  const info = await assertRunning(o, good);
  if (info.updated?.version !== good) throw new Error(`GET /api/v1/instance returns updated ${JSON.stringify(info.updated)}. It should name ${good}`);
  if (JSON.stringify(info.updated.notes) !== JSON.stringify([`The upgrade test built ${good}.`])) throw new Error(`The notes of ${good} are ${JSON.stringify(info.updated.notes)}`);
  if (!(await upgradeTableExists(o.dbPort))) throw new Error(`The migration of ${good} did not apply`);
  await assertKept(o, `after the update to ${good}`);
  await assertDrainEnded(o, `after the update to ${good}`);
  say(`ok: ${good} runs, its migration applied, the organization, the task and the run remain, and the server says it was updated`);

  say(`update from ${good} to ${bad}, whose server exits at start`);
  const failed = cli(o.shim, "update", "--from-tarball", badTarball);
  if (failed === 0) throw new Error(`The update to ${bad} exited 0, but its server cannot start`);
  await assertRunning(o, good);
  if (!(await upgradeTableExists(o.dbPort))) throw new Error(`The data of ${good} did not come back after the failed update`);
  await assertKept(o, `after the failed update to ${bad}`);
  await assertDrainEnded(o, `after the failed update to ${bad}`);
  say(`ok: the update to ${bad} rolled back by itself, ${good} runs on its data, and new work starts again`);

  say(`rollback from ${good} to ${o.version}`);
  const rolledBack = cli(o.shim, "rollback");
  if (rolledBack !== 0) throw new Error(`The rollback to ${o.version} exited ${rolledBack}`);
  await assertRunning(o, o.version);
  if (await upgradeTableExists(o.dbPort)) throw new Error(`The data is not the backup of ${o.version}: the table of the ${good} migration remains`);
  await assertKept(o, `after the rollback to ${o.version}`);
  await assertDrainEnded(o, `after the rollback to ${o.version}`);
  say(`ok: ${o.version} runs again, with the data of the backup taken before the update`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    // The stack, not just the message: a failure here is a developer's problem to fix and `fetch failed` on its own
    // says nothing about which call failed.
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exit(1);
  });
}
