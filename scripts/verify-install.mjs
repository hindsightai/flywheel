#!/usr/bin/env node
// The scripted install, taken the way a stranger takes it: `npm pack` the CLI, `npm install` that tarball into an
// empty directory (what `npx @vectorize-io/hindsight-os` does), then `onboard` and `start` under a clean HOS_HOME, then the four
// calls that create an organization, an agent and a task, and finally the assertions: the web app answers and one run
// completed. Nothing from this checkout is on the path the installed program takes, so a packaging mistake — a file left out of `files`, a lifecycle script the installer skipped, a
// version that cannot be read — fails here rather than on someone's machine.
//
// CI runs it on every push to main; run it yourself before tagging a release:
//   pnpm verify:install          # pnpm build first, then this
//   node scripts/verify-install.mjs [--home <dir>] [--harness fake|claude_local|codex_local] [--keep] [--managed] [--tarball <file>]
//
// `--tarball` installs that file in place of a new `npm pack`. The release workflow uses it to verify the tarball it
// then publishes.
//
// The memory service and the coding agent are the two things a verification must not need: with the default
// `--harness fake` the memory client is the in-memory one (no multi-gigabyte download) and agents run on the test
// adapter, which calls the agent API over HTTP exactly as a real coding agent does. Everything else — the embedded
// Postgres, the migrations, the secrets key, the bundled API server, the bundled web app, the scheduler — is the
// real thing.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function parseArgs(argv) {
  const out = { home: mkdtempSync(join(tmpdir(), "hindsight-os-verify-")), harness: "fake", keep: false, managed: false, tarball: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--home") out.home = argv[++i];
    else if (argv[i] === "--harness") out.harness = argv[++i];
    else if (argv[i] === "--keep") out.keep = true;
    else if (argv[i] === "--managed") out.managed = true;
    else if (argv[i] === "--tarball") out.tarball = argv[++i];
  }
  return out;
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
function installFromTarball(packDir, installDir, given) {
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
  writeFileSync(join(installDir, "package.json"), `${JSON.stringify({ name: "hindsight-os-verify", private: true }, null, 2)}\n`);
  run("npm", ["install", "--no-audit", "--no-fund", tarballPath], { cwd: installDir });
  const bin = join(installDir, "node_modules/.bin/hindsight-os");
  if (!existsSync(bin)) throw new Error("the installed package exposes no hindsight-os command");
  if ((statSync(bin).mode & 0o111) === 0) throw new Error(`${bin} is not executable`);
  return join(installDir, "node_modules/@vectorize-io/hindsight-os/dist/index.js");
}

/** A harness starts the agents' tools the way the server's `agentMcpSpec` says: Node runs the bundle. This asks it to answer `initialize`. */
function assertAgentToolsStart(bundle) {
  const request = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "verify-install", version: "0" } } };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bundle], {
      env: { ...process.env, HOS_API_URL: "http://127.0.0.1:9", HOS_API_KEY: "verify", HOS_COMPANY_ID: "verify", HOS_AGENT_ID: "verify", HOS_AGENT_CLAIMS: "" },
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

async function api(port, method, path, body) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? undefined : res.json();
}

async function waitUntil(check, ms, label, child) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) throw new Error(`the instance stopped (exit ${child.exitCode}) while waiting for ${label}`);
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fake = args.harness === "fake";
  const workDir = mkdtempSync(join(tmpdir(), "hindsight-os-verify-pkg-"));
  // Ports well away from anything a developer runs; `onboard` moves up from each one if it is taken and records what
  // it chose, which is what this script then reads rather than assuming.
  const env = {
    ...process.env,
    HOS_HOME: args.home,
    HOS_INSTANCE: "default",
    // The supervisor runs the bundled server with NODE_ENV=production, where the test adapter is registered only
    // when it is asked for by name.
    HOS_FAKE_ADAPTER: "1",
    HOS_HINDSIGHT_MODE: fake ? "fake" : (process.env.HOS_HINDSIGHT_MODE ?? "real"),
    HOS_SERVER_PORT: process.env.HOS_VERIFY_SERVER_PORT ?? "4890",
    HOS_WEB_PORT: process.env.HOS_VERIFY_WEB_PORT ?? "3290",
    HOS_PG_PORT: process.env.HOS_VERIFY_PG_PORT ?? "54390",
    HOS_HINDSIGHT_PORT: process.env.HOS_VERIFY_HINDSIGHT_PORT ?? "8890",
  };
  // Whatever this machine's shell says about databases, memory services, and web ports is none of this install's
  // business: a verification that adopted them would not be verifying an install.
  for (const key of ["HOS_DATABASE_URL", "HOS_HINDSIGHT_URL", "HOS_HINDSIGHT_API_KEY", "HOS_API_URL", "HOS_PUBLIC_URL", "PORT", "HOSTNAME"]) delete env[key];

  say(`packing and installing the CLI into ${workDir}`);
  const cli = installFromTarball(join(workDir, "pack"), join(workDir, "install"), args.tarball);
  const version = spawnSync(process.execPath, [cli, "--version"], { encoding: "utf8", env });
  const expected = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).version;
  if (version.stdout.trim() !== expected) throw new Error(`the installed command reports version "${version.stdout.trim()}", not ${expected}`);
  say(`installed hindsight-os ${expected}`);

  say(`onboard --yes into ${args.home}`);
  run(process.execPath, [cli, "onboard", "--yes", "--no-service", "--no-browser", "--no-start"], { env });
  const config = JSON.parse(readFileSync(join(args.home, "default", "config.json"), "utf8"));
  if (fake && config.hindsight.mode !== "fake") throw new Error(`onboard wrote hindsight.mode "${config.hindsight.mode}" with HOS_HINDSIGHT_MODE=fake`);
  const port = config.server.port;
  const webUrl = `http://127.0.0.1:${config.web.port}`;

  // A background service runs the managed copy under <home>/lib/<version>, with no npm install beside it. --managed
  // starts that copy, so anything the copy leaves out fails here.
  let command = process.execPath;
  let startArgs = [cli, "start"];
  if (args.managed) {
    say("the managed copy");
    run(process.execPath, [cli, "install-managed"], { env });
    command = join(args.home, "bin", "hindsight-os");
    startArgs = ["start"];
  }
  say("start");
  const child = spawn(command, startArgs, { stdio: "inherit", env });
  try {
    // The first start initialises a PostgreSQL cluster, applies every migration, and starts two Node servers; with a
    // real memory service it also resolves several gigabytes of wheels, which is what the long wait is for.
    await waitUntil(async () => (await fetch(`http://127.0.0.1:${port}/api/v1/health`)).status === 200, 20 * 60 * 1000, "the API", child);
    // The wizard's own first screen, from the bundled web app. The API answers before the web child is even
    // spawned, so this waits rather than asking once. A redirect is an answer: the page settles the visitor's
    // language before it renders, so what matters is that it is served and does not fail.
    await waitUntil(async () => {
      await fetch(webUrl, { redirect: "manual" });
      return true;
    }, 5 * 60 * 1000, "the web app", child);
    const page = await fetch(webUrl, { redirect: "manual" });
    if (page.status >= 400) throw new Error(`the web app answered ${page.status} at ${webUrl}`);
    say(`the web app answers at ${webUrl} (${page.status})`);

    say("the agents' tool server, as a harness starts it");
    await assertAgentToolsStart(join(dirname(cli), "agent-mcp.js"));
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
      child,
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
    const entry = (entries.items ?? entries).find((item) => item.key === "automate-seo-strategy");
    if (!entry) throw new Error("the catalog does not list automate-seo-strategy");
    const catalogOrganization = await api(port, "POST", "/api/v1/companies", { name: "Verify Catalog", slug: "verify-catalog" });
    await api(port, "POST", `/api/v1/companies/${catalogOrganization.id}/solutions/automate-seo-strategy/instantiate`, { name: "Verify catalog entry", variables: {} });
    say("ok: a catalog entry installed");
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      const force = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 30_000);
      child.once("exit", () => {
        clearTimeout(force);
        resolve();
      });
    });
    if (args.keep) say(`kept ${args.home} and ${workDir}`);
    else for (const dir of [args.home, workDir]) rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    // The stack, not just the message: a failure here is a developer's problem to fix and `fetch failed` on its own
    // says nothing about which call failed.
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exit(1);
  });
}
