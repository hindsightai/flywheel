import { after, test } from "node:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { fakeExec, tempHome } from "../helpers";
import { defaultConfig, HINDSIGHT_CLOUD_URL, writeConfig } from "../../src/config";
import { instancePaths } from "../../src/home";
import { ensureSecretsKey } from "../../src/secrets-key";
import { runChecks, type CheckContext } from "../../src/checks/index";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");

function context(overrides: Partial<CheckContext> = {}): CheckContext {
  return {
    paths,
    env: {},
    nodeVersion: "v22.19.0",
    exec: fakeExec({}),
    isPortFree: async () => true,
    healthy: async () => false,
    harnesses: async () => ({ items: [], recommended: null }),
    serviceStatus: async () => null,
    pgReady: async () => false,
    findChromium: () => null,
    mediaToolkit: null,
    ...overrides,
  };
}

test("with nothing configured, doctor fails the config check and says how to fix it", async () => {
  const results = await runChecks(context());
  const config = results.find((r) => r.name === "Configuration")!;
  assert.equal(config.status, "fail");
  assert.match(config.fix!, /flywheel onboard/);
  assert.equal(results.find((r) => r.name === "Node")?.status, "pass");
  // Nothing that needs the configuration is reported: the one failing line above is the whole answer.
  assert.equal(results.find((r) => r.name === "Database"), undefined);
});

test("an old Node fails with the version it wants", async () => {
  const node = (await runChecks(context({ nodeVersion: "v20.11.0" }))).find((r) => r.name === "Node")!;
  assert.equal(node.status, "fail");
  assert.match(node.message, /22\.19/);
});

test("a configured, running instance passes database, memory, service, and ports; harness lines report sign-in state", async () => {
  writeConfig(paths, defaultConfig("default"));
  ensureSecretsKey(paths);
  const results = await runChecks(
    context({
      platform: "linux",
      exec: fakeExec({ '/bin/codex sandbox -c sandbox_mode="workspace-write" -c sandbox_workspace_write.network_access=true -- /bin/pwd': { code: 1, stderr: "bwrap: setting up uid map: Permission denied" } }),
      pgReady: async () => true,
      healthy: async () => true,
      isPortFree: async () => false,
      serviceStatus: async () => ({ platform: "launchd", name: "io.hindsightai.flywheel.default", installed: true, active: true, pid: 1, definitionPath: "/p" }),
      harnesses: async () => ({
        recommended: "claude_local",
        items: [
          { kind: "claude_local", label: "Claude Code", binary: "claude", status: "ready", path: "/bin/claude", version: "2.1.269", account: "a@b.c (max)", detail: null, detailCode: null, adapter: true, install: "npm install -g @anthropic-ai/claude-code", apiKeyEnv: "ANTHROPIC_API_KEY", models: [], defaultModel: null, fields: [] },
          { kind: "codex_local", label: "Codex", binary: "codex", status: "needs_login", path: "/bin/codex", version: "0.145.0", account: null, detail: null, detailCode: null, adapter: true, install: "npm install -g @openai/codex", apiKeyEnv: "OPENAI_API_KEY", models: [], defaultModel: null, fields: [] },
        ],
      }),
    }),
  );
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  assert.equal(byName["Database"]?.status, "pass");
  assert.equal(byName["Memory service"]?.status, "pass");
  assert.equal(byName["Background service"]?.status, "pass");
  assert.equal(byName["Ports"]?.status, "pass", "ports in use by a running instance are fine");
  assert.equal(byName["Claude Code"]?.status, "pass");
  assert.match(byName["Claude Code"]!.message, /a@b\.c/);
  assert.equal(byName["Codex sandbox"]?.status, "fail");
  assert.match(byName["Codex sandbox"]!.message, /setting up uid map/);
  assert.equal(byName["Codex"]?.status, "warn");
  assert.match(byName["Codex"]!.fix!, /codex login/);
  assert.equal(byName["Secrets key"]?.status, "pass");
});

test("a managed memory service with no model signed in and no key warns with the fix", async () => {
  writeConfig(paths, defaultConfig("default"));
  const memoryModel = (await runChecks(context({ healthy: async () => true }))).find((r) => r.name === "Memory model")!;
  assert.equal(memoryModel.status, "warn");
  assert.match(memoryModel.fix!, /flywheel configure --memory embedded/);
});

test("a managed memory service on Ollama needs no key, and one with a chosen model and key says which model", async () => {
  const base = defaultConfig("default");
  if (base.hindsight.mode !== "managed") throw new Error("the default config runs Embedded Hindsight");
  writeConfig(paths, { ...base, hindsight: { ...base.hindsight, llmProvider: "ollama", llmModel: "llama3.2", llmBaseUrl: "http://10.0.0.5:11434" } });
  const ollama = (await runChecks(context({ healthy: async () => true }))).find((r) => r.name === "Memory model")!;
  assert.equal(ollama.status, "pass");
  assert.equal(ollama.message, "Embedded Hindsight reads each run with llama3.2 on Ollama at http://10.0.0.5:11434");
  writeConfig(paths, { ...base, hindsight: { ...base.hindsight, llmProvider: "anthropic", llmModel: "claude-haiku-4-5-20251001" } });
  const keyed = (await runChecks(context({ healthy: async () => true, env: { HINDSIGHT_API_LLM_API_KEY: "sk-ant-test" } }))).find((r) => r.name === "Memory model")!;
  assert.equal(keyed.status, "pass");
  assert.match(keyed.message, /claude-haiku-4-5-20251001 from Anthropic/);
});

test("Hindsight Cloud with no API key fails and names the command that sets one; with a key it names Hindsight Cloud", async () => {
  writeConfig(paths, { ...defaultConfig("default"), hindsight: { mode: "external", url: HINDSIGHT_CLOUD_URL } });
  const memory = (results: Awaited<ReturnType<typeof runChecks>>) => results.find((r) => r.name === "Memory service")!;
  const missing = memory(await runChecks(context({ healthy: async () => true })));
  assert.equal(missing.status, "fail");
  assert.match(missing.fix!, /flywheel configure --memory cloud/);
  const keyed = memory(await runChecks(context({ healthy: async () => true, env: { FLYWHEEL_HINDSIGHT_API_KEY: "hsk_test" } })));
  assert.equal(keyed.status, "pass");
  assert.equal(keyed.message, "Hindsight Cloud, answering");
});

test("a memory service run through uvx names where its data is, and warns when the directory is missing", async () => {
  writeConfig(paths, defaultConfig("default"));
  const userHome = join(home, "doctor-user");
  const memoryData = (results: Awaited<ReturnType<typeof runChecks>>) => results.find((r) => r.name === "Memory data");
  const missing = memoryData(await runChecks(context({ env: { HOME: userHome } })))!;
  assert.equal(missing.status, "warn");
  assert.match(missing.message, /\.pg0\/instances\/flywheel-default/);
  assert.match(missing.fix!, /update/);

  mkdirSync(join(userHome, ".pg0", "instances", "flywheel-default", "data"), { recursive: true });
  assert.equal(memoryData(await runChecks(context({ env: { HOME: userHome } })))?.status, "pass");

  // A container keeps the data in its own volume, so there is no directory to look for.
  writeConfig(paths, { ...defaultConfig("default"), hindsight: { ...defaultConfig("default").hindsight, runner: "docker" } });
  assert.equal(memoryData(await runChecks(context({ env: { HOME: userHome } }))), undefined);
});

test("a machine with no signed-in coding agent fails with the one thing to install", async () => {
  writeConfig(paths, defaultConfig("default"));
  const results = await runChecks(
    context({
      harnesses: async () => ({
        recommended: null,
        items: [
          { kind: "claude_local", label: "Claude Code", binary: "claude", status: "missing", path: null, version: null, account: null, detail: null, detailCode: null, adapter: true, install: "npm install -g @anthropic-ai/claude-code", apiKeyEnv: "ANTHROPIC_API_KEY", models: [], defaultModel: null, fields: [] },
          { kind: "codex_local", label: "Codex", binary: "codex", status: "needs_login", path: "/bin/codex", version: "0.145.0", account: null, detail: null, detailCode: null, adapter: true, install: "npm install -g @openai/codex", apiKeyEnv: "OPENAI_API_KEY", models: [], defaultModel: null, fields: [] },
          { kind: "opencode_local", label: "OpenCode", binary: "opencode", status: "needs_login", path: "/bin/opencode", version: "1.18.5", account: null, detail: null, detailCode: null, adapter: false, install: "npm install -g opencode-ai", apiKeyEnv: "OPENROUTER_API_KEY", models: [], defaultModel: null, fields: [] },
          { kind: "gemini_local", label: "Gemini CLI", binary: "gemini", status: "missing", path: null, version: null, account: null, detail: null, detailCode: null, adapter: false, install: "npm install -g @google/gemini-cli", apiKeyEnv: "GEMINI_API_KEY", models: [], defaultModel: null, fields: [] },
        ],
      }),
    }),
  );
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  const agent = byName["Coding agent"]!;
  assert.equal(agent.status, "fail");
  assert.match(agent.fix!, /npm install -g @openai\/codex|codex login/);
  assert.equal(byName["Claude Code"]?.status, "warn");
  assert.match(byName["Claude Code"]!.fix!, /npm install -g @anthropic-ai\/claude-code/);
  // A coding agent nothing can run on yet is reported as present and given no step, because signing in would change nothing.
  assert.equal(byName["OpenCode"]?.status, "pass");
  assert.equal(byName["OpenCode"]?.fix, undefined);
  // One that is not installed and could not be used anyway is not printed at all.
  assert.equal(byName["Gemini CLI"], undefined);
});

test("a sign-in check that did not answer is a warning with its own next step, never a sign-in instruction", async () => {
  writeConfig(paths, defaultConfig("default"));
  const results = await runChecks(
    context({
      harnesses: async () => ({
        recommended: null,
        items: [
          { kind: "claude_local", label: "Claude Code", binary: "claude", status: "unknown", path: "/bin/claude", version: "2.1.269", account: null, detail: "Installed, but the sign-in check did not answer within 15 s.", detailCode: "probe_timeout", adapter: true, install: "npm install -g @anthropic-ai/claude-code", apiKeyEnv: "ANTHROPIC_API_KEY", models: [], defaultModel: null, fields: [] },
        ],
      }),
    }),
  );
  const claude = results.find((r) => r.name === "Claude Code")!;
  assert.equal(claude.status, "warn");
  assert.match(claude.message, /did not answer/);
  assert.match(claude.fix!, /claude/);
  assert.doesNotMatch(claude.fix!, /auth login/);
});

test("--only reports just that check, and still names a missing configuration it needed", async () => {
  rmSync(paths.config, { force: true });
  const ports = await runChecks(context(), { only: ["ports"] });
  assert.deepEqual(
    ports.map((r) => r.name),
    ["Configuration"],
  );
  writeConfig(paths, defaultConfig("default"));
  const justPorts = await runChecks(context(), { only: ["ports"] });
  assert.deepEqual(
    justPorts.map((r) => r.name),
    ["Ports"],
  );
  await assert.rejects(() => runChecks(context(), { only: ["nonsense"] }), /nonsense/);
});

test("busy ports with nothing running name the program to stop and the file to change", async () => {
  writeConfig(paths, defaultConfig("default"));
  const ports = (await runChecks(context({ isPortFree: async (port) => port !== 3200 }), { only: ["ports"] }))[0]!;
  assert.equal(ports.status, "fail");
  assert.match(ports.message, /3200/);
  assert.match(ports.fix!, /config\.json/);
});

test("doctor exits non-zero when a check failed, so a script can gate on it", async () => {
  // End to end through the real binary: `embedded-postgres` installs an exit hook that calls process.exit(0), so this
  // is the only way to know that nothing `doctor` imports has taken its exit code away again.
  const cli = fileURLToPath(new URL("../../src/index.ts", import.meta.url));
  const empty = tempHome();
  after(empty.cleanup);
  const broken = spawnSync(process.execPath, ["--import", "tsx", cli, "doctor", "--only", "node"], { env: { ...process.env, FLYWHEEL_HOME: empty.home, FLYWHEEL_INSTANCE: "default" }, encoding: "utf8" });
  assert.equal(broken.status, 1, broken.stdout + broken.stderr);
  assert.match(broken.stdout, /No configuration for instance default/);
  assert.match(broken.stdout, /Run `flywheel onboard`/);
});

test("the browser check passes on the browser the server finds, and names browser install when there is none", async () => {
  writeConfig(paths, defaultConfig("default"));
  const none = await runChecks(context({ findChromium: () => null }), { only: ["browser"] });
  const missing = none.find((r) => r.name === "Browser")!;
  assert.equal(missing.status, "warn");
  assert.match(missing.fix!, /flywheel browser install/);

  const found = await runChecks(context({ findChromium: () => "/usr/bin/chromium" }), { only: ["browser"] });
  assert.deepEqual(found.find((r) => r.name === "Browser"), { name: "Browser", status: "pass", message: "/usr/bin/chromium, with Chrome's sandbox" });
  const bare = await runChecks(context({ findChromium: () => "/usr/bin/chromium", env: { FLYWHEEL_CHROMIUM_NO_SANDBOX: "1" } }), { only: ["browser"] });
  assert.equal(bare.find((r) => r.name === "Browser")?.message, "/usr/bin/chromium, without Chrome's sandbox (FLYWHEEL_CHROMIUM_NO_SANDBOX=1)");

  const relay = await runChecks(context({ env: { FLYWHEEL_BROWSER_RELAY_URL: "http://127.0.0.1:9222" } }), { only: ["browser"] });
  assert.equal(relay.find((r) => r.name === "Browser")?.status, "pass");

  const exec = fakeExec({ "ldd /usr/bin/chromium": { stdout: "\tlibnss3.so => not found\n" } });
  const libs = await runChecks(context({ findChromium: () => "/usr/bin/chromium", platform: "linux", exec }), { only: ["browser"] });
  const broken = libs.find((r) => r.name === "Browser")!;
  assert.equal(broken.status, "warn");
  assert.match(broken.message, /cannot load libnss3\.so/);
  assert.match(broken.fix!, /flywheel browser install/);
});

test("doctor media prints one line for each missing media part, with the command that installs it", async () => {
  writeConfig(paths, defaultConfig("default"));
  const exec = fakeExec({ "apt-get --version": {} });
  const results = await runChecks(context({ exec, platform: "linux", root: false, env: { PATH: "" }, mediaToolkit: null }), { only: ["media"] });
  const media = results.filter((r) => r.name === "Media");
  assert.ok(media.length >= 9, JSON.stringify(media));
  assert.ok(media.every((r) => r.status === "warn"));
  assert.deepEqual(media[1], {
    name: "Media",
    status: "warn",
    message: "Not installed: ffmpeg and ffprobe",
    fix: "Run `sudo apt-get update && sudo apt-get install -y --no-install-recommends ffmpeg`, or `flywheel media install`",
  });
  assert.ok(media.some((r) => r.message === "Not installed: the Kokoro voice" && r.fix === "Run `flywheel media install`"));
});

test("the tests of the media tools run only when media-tools is named, and name a missing checkout", async () => {
  writeConfig(paths, defaultConfig("default"));
  const all = await runChecks(context({ env: { PATH: "" }, mediaToolkit: null }));
  assert.equal(all.find((r) => r.name.startsWith("Media tool")), undefined);
  const named = await runChecks(context({ env: { PATH: "" } }), { only: ["media-tools"] });
  assert.match(named.find((r) => r.name === "Media tools")!.message, /There is no media toolkit at .*media\/tools, so its tests cannot run/);
});

test("doctor media says whether build.sh, qc and flywheel-say run", async () => {
  writeConfig(paths, defaultConfig("default"));
  const tools = join(paths.root, "media", "tools");
  const bin = join(paths.root, "media", "bin");
  for (const file of [join(tools, "video-engine", "build.sh"), join(tools, "bin", "qc"), join(bin, "flywheel-say")]) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "");
  }
  const exec = fakeExec({ [`${join(tools, "video-engine", "build.sh")} --help`]: {}, [`${join(bin, "flywheel-say")} --list-voices`]: { stdout: "af_heart\n" }, [`${join(tools, "bin", "qc")} --help`]: { code: 1, stderr: "ModuleNotFoundError: No module named 'svgelements'" } });
  const results = await runChecks(context({ exec, env: { PATH: "" } }), { only: ["media"] });
  assert.deepEqual(results.find((r) => r.name === "Media build.sh"), { name: "Media build.sh", status: "pass", message: "It runs" });
  assert.deepEqual(results.find((r) => r.name === "Media flywheel-say"), { name: "Media flywheel-say", status: "pass", message: "It runs" });
  assert.deepEqual(results.find((r) => r.name === "Media qc"), { name: "Media qc", status: "fail", message: "It does not run: ModuleNotFoundError: No module named 'svgelements'", fix: "Run `flywheel media install`" });
  rmSync(join(paths.root, "media"), { recursive: true, force: true });
});

test("doctor media says whether agents can make images, and how to set it up when they cannot", async () => {
  writeConfig(paths, defaultConfig("default"));
  const imagegen = join(paths.root, "media", "tools", "bin", "imagegen");
  mkdirSync(join(imagegen, ".."), { recursive: true });
  writeFileSync(imagegen, "");
  const none = "luna: not ready, Codex is not installed (the codex CLI is not on PATH)\ngemini: not ready, GEMINI_API_KEY is not set\n";
  const notReady = await runChecks(context({ exec: fakeExec({ [`${imagegen} status`]: { code: 2, stdout: none } }), env: { PATH: "" } }), { only: ["media"] });
  const warn = notReady.find((r) => r.name === "Media images")!;
  assert.equal(warn.status, "warn");
  assert.match(warn.message, /No image backend is ready on this machine, so agents cannot make images: luna: not ready/);
  assert.match(warn.fix!, /flywheel onboard/);
  // One backend is enough. imagegen still exits 2, because the other one is not ready.
  const codexOnly = "luna: Codex is signed in (/home/a/.codex)\ngemini: not ready, GEMINI_API_KEY is not set\n";
  const ready = await runChecks(context({ exec: fakeExec({ [`${imagegen} status`]: { code: 2, stdout: codexOnly } }), env: { PATH: "" } }), { only: ["media"] });
  assert.deepEqual(ready.find((r) => r.name === "Media images"), { name: "Media images", status: "pass", message: "Agents can make images: luna: Codex is signed in (/home/a/.codex)" });
  rmSync(join(paths.root, "media"), { recursive: true, force: true });
});
