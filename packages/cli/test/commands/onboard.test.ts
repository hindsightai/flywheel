import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { tempHome } from "../helpers";
import { defaultConfig, HINDSIGHT_CLOUD_URL, isManaged, readConfig, readEnvFile, writeConfig, type InstanceConfig, type ManagedHindsight } from "../../src/config";
import { instancePaths } from "../../src/home";
import { ensureBrowser } from "../../src/browser-install";
import { readAccessToken } from "../../src/commands/access-token";
import { planOnboard, runOnboard, type MemoryChoice } from "../../src/commands/onboard";
import { WEB_HOSTNAME } from "../../src/commands/start";

const { home, cleanup } = tempHome();
after(cleanup);

/** No test downloads a browser. The browser step has its own tests in browser-install.test.ts. */
const skipBrowser = async () => {};
const skipMedia = async () => {};

/** The memory service block of a config whose memory service runs on this computer. */
function managedMemory(config: InstanceConfig | null | undefined): ManagedHindsight {
  assert.ok(config && isManaged(config), "the memory service runs on this computer");
  return config.hindsight;
}

test("planOnboard picks free ports starting at the defaults, and reuses a healthy FLYWHEEL_HINDSIGHT_URL with only its address", async () => {
  const plan = await planOnboard(
    { instanceId: "default", env: { FLYWHEEL_HINDSIGHT_URL: "http://localhost:8888" }, dev: false },
    { isPortFree: async (p) => p !== 4800 && p !== 8888 && p !== 54331, healthy: async (u) => u === "http://localhost:8888", harnessLogin: async () => "claude-code" },
  );
  assert.equal(plan.config.server.port, 4801);
  assert.equal(plan.config.web.port, 3200);
  assert.deepEqual(plan.config.database, { mode: "embedded", port: 54330, engine: "pg0" });
  assert.deepEqual(plan.config.hindsight, { mode: "external", url: "http://localhost:8888" });
});

test("planOnboard gives Embedded Hindsight a free port, the pg0 port above the database's, and the model a person chose", async () => {
  const plan = await planOnboard(
    { instanceId: "default", env: {}, dev: false, memory: { kind: "embedded", model: { provider: "gemini", model: "gemini-2.5-flash", apiKey: "g-test" } } },
    { isPortFree: async (p) => p !== 4800 && p !== 8888 && p !== 54331, healthy: async () => false, harnessLogin: async () => "claude-code" },
  );
  assert.ok(isManaged(plan.config));
  assert.equal(plan.config.hindsight.port, 8889);
  assert.equal(plan.config.hindsight.pg0Port, 54332, "the first free port above the control plane's database");
  assert.equal(plan.config.hindsight.llmProvider, "gemini", "a coding agent sign-in does not become the model of the memory service");
  assert.equal(plan.config.hindsight.llmModel, "gemini-2.5-flash");
  assert.ok(plan.notes.includes("Embedded Hindsight reads each run with gemini-2.5-flash from Gemini."), plan.notes.join("\n"));
});

test("planOnboard with no model chosen keeps the default provider and says how to choose one", async () => {
  const plan = await planOnboard({ instanceId: "default", env: {}, dev: false }, { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => "claude-code" });
  assert.ok(isManaged(plan.config));
  assert.equal(plan.config.hindsight.llmProvider, "openai");
  assert.equal(plan.config.hindsight.llmModel, undefined);
  assert.ok(plan.notes.some((n) => n.startsWith("Embedded Hindsight has no model yet") && n.includes("flywheel configure --memory embedded")), plan.notes.join("\n"));
});

test("planOnboard adopts a memory service already answering on 8888 (or FLYWHEEL_HINDSIGHT_PORT) without FLYWHEEL_HINDSIGHT_URL, so nothing is downloaded", async () => {
  const probed: string[] = [];
  const healthy = async (u: string) => {
    probed.push(u);
    return u === "http://127.0.0.1:8888";
  };
  const plan = await planOnboard({ instanceId: "default", env: {}, dev: false }, { isPortFree: async () => true, healthy, harnessLogin: async () => null });
  assert.deepEqual(plan.config.hindsight, { mode: "external", url: "http://127.0.0.1:8888" });
  assert.ok(plan.notes.some((n) => n.includes("http://127.0.0.1:8888") && n.includes("already running")));
  assert.deepEqual(probed, ["http://127.0.0.1:8888"]);
  const other = await planOnboard({ instanceId: "default", env: { FLYWHEEL_HINDSIGHT_PORT: "8891" }, dev: false }, { isPortFree: async () => true, healthy: async (u) => u === "http://127.0.0.1:8891", harnessLogin: async () => null });
  assert.deepEqual(other.config.hindsight, { mode: "external", url: "http://127.0.0.1:8891" });
  const none = await planOnboard({ instanceId: "default", env: {}, dev: false }, { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null });
  assert.equal(managedMemory(none.config).port, 8888);
});

/**
 * `FLYWHEEL_HINDSIGHT_MODE=fake` is the documented way to run with memory simulated in memory (CI, offline work on the
 * web app, the scripted install verification). It has to reach the configuration `onboard` writes, or the supervisor
 * would go and download a memory service the operator just said they did not want — and nothing on this machine,
 * the memory service the operator already runs least of all, is probed on the way there.
 */
test("planOnboard writes a fake memory service when FLYWHEEL_HINDSIGHT_MODE says so, and probes nothing", async () => {
  const probed: string[] = [];
  const plan = await planOnboard(
    { instanceId: "default", env: { FLYWHEEL_HINDSIGHT_MODE: "fake" }, dev: false },
    {
      isPortFree: async () => true,
      healthy: async (u) => {
        probed.push(u);
        return true;
      },
      harnessLogin: async () => {
        throw new Error("no coding agent is asked about when there is no memory service to give a model to");
      },
    },
  );
  assert.deepEqual(plan.config.hindsight, { mode: "fake" });
  assert.deepEqual(probed, []);
  assert.ok(plan.notes.some((n) => n.includes("simulated")));
});

test("planOnboard honours FLYWHEEL_DATABASE_URL as an external database and the ports a developer's .env names", async () => {
  const plan = await planOnboard(
    { instanceId: "dev", env: { FLYWHEEL_DATABASE_URL: "postgresql://flywheel:flywheel@localhost:5440/flywheel", FLYWHEEL_SERVER_PORT: "4800", FLYWHEEL_WEB_PORT: "3200" }, dev: true },
    { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null },
  );
  assert.deepEqual(plan.config.database, { mode: "external", url: "postgresql://flywheel:flywheel@localhost:5440/flywheel" });
  assert.equal(managedMemory(plan.config).pg0Port, 54331, "an external database leaves pg0 at the default");
  assert.equal(managedMemory(plan.config).llmProvider, "openai");
  assert.ok(plan.notes.every((n) => !n.includes("flywheel:flywheel@")), "the database password is never printed");
});

test("runOnboard --yes writes config and the secrets key, keeps an existing config, and starts nothing when asked not to", async () => {
  const paths = instancePaths(home, "default");
  const started: string[] = [];
  const deps = {
    isPortFree: async () => true,
    healthy: async () => false,
    harnessLogin: async () => "claude-code" as const,
    start: async () => {
      started.push("start");
    },
    installService: async () => {
      started.push("service");
    },
    openBrowser: async () => true,
    ensureBrowser: skipBrowser, ensureMedia: skipMedia,
    say: () => {},
  };
  await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} }, { ...deps, paths });
  assert.ok(existsSync(paths.config));
  assert.ok(existsSync(paths.secretsKey));
  assert.equal(statSync(paths.secretsKey).mode & 0o777, 0o600);
  assert.equal(statSync(paths.config).mode & 0o777, 0o600);
  const first = readConfig(paths)!;
  assert.equal(managedMemory(first).llmProvider, "openai", "a coding agent sign-in does not become the model of the memory service");
  writeConfig(paths, { ...first, hindsight: { ...managedMemory(first), llmProvider: "anthropic" } });
  await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} }, { ...deps, paths, harnessLogin: async () => "openai-codex" });
  assert.equal(managedMemory(readConfig(paths)).llmProvider, "anthropic", "an existing config is preserved");
  assert.deepEqual(started, []);
});

test("runOnboard --yes starts the instance and opens the app when it is allowed to", async () => {
  const paths = instancePaths(home, "starts");
  const started: string[] = [];
  const opened: string[] = [];
  await runOnboard(
    { instanceId: "starts", yes: true, service: false, browser: true, start: true, env: {} },
    {
      paths,
      isPortFree: async () => true,
      healthy: async () => false,
      harnessLogin: async () => null,
      start: async (o) => {
        started.push(`${o.instance}:${o.dev ? "dev" : "bundled"}`);
      },
      waitForUrl: async () => true,
      openBrowser: async (url) => {
        opened.push(url);
        return true;
      },
      ensureBrowser: skipBrowser, ensureMedia: skipMedia,
      say: () => {},
    },
  );
  assert.deepEqual(started, ["starts:bundled"]);
  // The browser is opened from the background wait, not before the supervisor has something to show.
  await new Promise((r) => setImmediate(r));
  // The host, not just the port: `next dev` serves its own development resources only to the origin it was started
  // with, so an address that differs from WEB_HOSTNAME loads the page and none of its scripts. Tied to the constant
  // rather than spelled out, so the two cannot drift apart again.
  assert.deepEqual(opened, [`http://${WEB_HOSTNAME}:${readConfig(paths)!.web.port}`]);
  assert.ok(!opened[0]!.includes("127.0.0.1"), "the spelling next dev refuses its own chunks to");
});

/**
 * Asked to set up and start, with the instance already running. The state asked for is the state found, so the answer
 * is one sentence and no work: nothing is started, and nothing is thrown for a package manager to wrap in two more
 * lines about recursive exec. It must also come before the setup narrative, or the screen says it is starting and
 * then fails.
 */
test("runOnboard says where a running instance already is, starts nothing, and says it before anything else", async () => {
  const paths = instancePaths(home, "running");
  const lines: string[] = [];
  const started: string[] = [];
  const base = {
    paths,
    isPortFree: async () => true,
    healthy: async () => false,
    harnessLogin: async () => null,
    start: async (o: { instance: string; dev: boolean }) => void started.push(o.instance),
    waitForUrl: async () => true,
    openBrowser: async () => true,
    ensureBrowser: skipBrowser, ensureMedia: skipMedia,
    say: (line: string) => void lines.push(line),
  };
  // One real onboarding first, so there is a configuration to read the port out of.
  await runOnboard({ instanceId: "running", yes: true, service: false, browser: false, start: false, env: {} }, base);
  const port = readConfig(paths)!.web.port;

  // This process is alive, so readPid's signal-0 check confirms it exactly as it would a real supervisor.
  mkdirSync(paths.run, { recursive: true });
  writeFileSync(paths.pidFile, `${process.pid}\n`);
  lines.length = 0;
  await runOnboard({ instanceId: "running", yes: true, service: false, browser: true, start: true, env: {} }, base);

  assert.deepEqual(started, [], "nothing is started");
  const answer = lines.filter((l) => l.includes("Already running"));
  assert.equal(answer.length, 1, `one sentence, not a narrative: ${JSON.stringify(lines)}`);
  assert.ok(answer[0]!.includes(`http://${WEB_HOSTNAME}:${port}`), "it names where the instance already is");
  // Nothing may claim it is starting, which is what the old order printed before throwing at the very end.
  assert.ok(!lines.some((l) => /Starting here|Configured\./.test(l)), `nothing promises a start: ${JSON.stringify(lines)}`);
});

test("runOnboard --no-start still configures while an instance runs, because it was never asked to start one", async () => {
  const paths = instancePaths(home, "configure-only");
  mkdirSync(paths.run, { recursive: true });
  writeFileSync(paths.pidFile, `${process.pid}\n`);
  await runOnboard(
    { instanceId: "configure-only", yes: true, service: false, browser: false, start: false, env: {} },
    { paths, isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null, start: async () => {}, waitForUrl: async () => true, openBrowser: async () => true, ensureBrowser: skipBrowser, ensureMedia: skipMedia, say: () => {} },
  );
  assert.ok(existsSync(paths.config), "the configuration is written");
});

test("a sign-in made during onboard does not change the model of the memory service", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    const paths = instancePaths(own, "default");
    let signedIn = false;
    await runOnboard(
      { instanceId: "default", yes: false, service: false, browser: false, start: false, env: {} },
      {
        paths,
        interactive: true,
        isPortFree: async () => true,
        healthy: async () => false,
        harnessLogin: async () => (signedIn ? "claude-code" : null),
        chooseMemory: async () => ({ kind: "embedded", model: { provider: "anthropic", model: "claude-haiku-4-5-20251001", apiKey: "sk-ant-test" } }),
        confirmAccessToken: async () => false,
        setUpImages: async () => false, setUpHarnesses: async () => {
          signedIn = true;
          return true;
        },
        ensureBrowser: skipBrowser, ensureMedia: skipMedia,
        say: () => {},
      },
    );
    assert.equal(managedMemory(readConfig(paths)).llmProvider, "anthropic");
    assert.equal(readEnvFile(paths.envFile).HINDSIGHT_API_LLM_API_KEY, "sk-ant-test", "the key that only the memory service reads");
    assert.equal(readEnvFile(paths.envFile).ANTHROPIC_API_KEY, undefined, "a harness would bill per token with this one");
  } finally {
    done();
  }
});

test("--yes skips the harness step", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    let asked = false;
    await runOnboard(
      { instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} },
      {
        paths: instancePaths(own, "default"),
        interactive: true,
        isPortFree: async () => true,
        healthy: async () => false,
        harnessLogin: async () => null,
        setUpImages: async () => false, setUpHarnesses: async () => {
          asked = true;
          return false;
        },
        ensureBrowser: skipBrowser, ensureMedia: skipMedia,
        say: () => {},
      },
    );
    assert.equal(asked, false);
  } finally {
    done();
  }
});

test("onboard on a running instance still offers the harness step, and restarts the service when a sign-in changed", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    const paths = instancePaths(own, "default");
    const config = defaultConfig("default");
    writeConfig(paths, config);
    mkdirSync(paths.run, { recursive: true });
    writeFileSync(paths.pidFile, `${process.pid}\n`);
    const said: string[] = [];
    let restarted = 0;
    await runOnboard(
      { instanceId: "default", yes: false, service: true, browser: false, start: true, env: {} },
      { paths, interactive: true, harnessLogin: async () => "claude-code", setUpImages: async () => false, setUpHarnesses: async () => true, restartService: async () => void (restarted += 1), ensureBrowser: skipBrowser, ensureMedia: skipMedia, say: (l) => said.push(l) },
    );
    assert.equal(restarted, 1);
    assert.equal(managedMemory(readConfig(paths)).llmProvider, config.hindsight.mode === "managed" ? config.hindsight.llmProvider : "", "the harness sign-in does not change the memory model");
    assert.ok(said.some((l) => l.includes("Already running")));
  } finally {
    done();
  }
});

test("with no terminal and no sign-in, onboard says agents cannot run yet", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    const said: string[] = [];
    await runOnboard(
      { instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} },
      { paths: instancePaths(own, "default"), isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null, ensureBrowser: skipBrowser, ensureMedia: skipMedia, say: (l) => said.push(l) },
    );
    assert.ok(said.some((l) => l.includes("agents cannot run yet")));
  } finally {
    done();
  }
});

/** The three places memory can be kept. A person at the terminal picks one on the first onboard. */
async function onboardWith(choice: MemoryChoice, env: NodeJS.ProcessEnv = {}) {
  const { home: own, cleanup: done } = tempHome();
  const paths = instancePaths(own, "default");
  const said: string[] = [];
  let asked = 0;
  await runOnboard(
    { instanceId: "default", yes: false, service: false, browser: false, start: false, env },
    {
      paths,
      interactive: true,
      isPortFree: async () => true,
      healthy: async () => false,
      harnessLogin: async () => "claude-code",
      chooseMemory: async () => {
        asked += 1;
        return choice;
      },
      confirmAccessToken: async () => false,
      setUpImages: async () => false, setUpHarnesses: async () => false,
      ensureBrowser: skipBrowser, ensureMedia: skipMedia,
      say: (l) => said.push(l),
    },
  );
  return { config: readConfig(paths)!, env: readEnvFile(paths.envFile), said, asked, done };
}

test("Embedded Hindsight runs on this computer and says which model reads the runs", async () => {
  const r = await onboardWith({ kind: "embedded", model: { provider: "ollama", model: "llama3.2", baseUrl: "http://127.0.0.1:11434" } });
  try {
    assert.equal(r.config.hindsight.mode, "managed");
    assert.ok(r.said.some((l) => l.includes("Embedded Hindsight, on this computer")));
    assert.ok(r.said.includes("Embedded Hindsight reads each run with llama3.2 on Ollama at http://127.0.0.1:11434."), r.said.join("\n"));
    assert.equal(r.env.HINDSIGHT_API_LLM_API_KEY, undefined, "Ollama has no key");
    assert.ok(r.said.every((l) => !l.includes("memory model")));
  } finally {
    r.done();
  }
});

test("Hindsight Cloud uses the Cloud address and keeps the API key in the instance .env", async () => {
  const r = await onboardWith({ kind: "cloud", apiKey: "hsk_test" });
  try {
    assert.deepEqual(r.config.hindsight, { mode: "external", url: HINDSIGHT_CLOUD_URL });
    assert.equal(r.env.FLYWHEEL_HINDSIGHT_API_KEY, "hsk_test");
    assert.ok(r.said.includes("memory: Hindsight Cloud"));
    assert.ok(r.said.every((l) => !l.includes("Embedded Hindsight")), "nothing is set up to run on this computer");
  } finally {
    r.done();
  }
});

test("External self-hosted Hindsight uses its address, and an API key only when one is given", async () => {
  const withKey = await onboardWith({ kind: "external", url: "https://hindsight.example.com", apiKey: "secret" });
  const without = await onboardWith({ kind: "external", url: "https://hindsight.example.com" });
  try {
    assert.deepEqual(withKey.config.hindsight, { mode: "external", url: "https://hindsight.example.com" });
    assert.equal(withKey.env.FLYWHEEL_HINDSIGHT_API_KEY, "secret");
    assert.equal(without.config.hindsight.mode, "external");
    assert.equal(without.env.FLYWHEEL_HINDSIGHT_API_KEY, undefined);
    assert.ok(without.said.includes("memory: your Hindsight at https://hindsight.example.com"));
  } finally {
    withKey.done();
    without.done();
  }
});

test("onboard does not ask where memory lives when FLYWHEEL_HINDSIGHT_URL already names it", async () => {
  const r = await onboardWith({ kind: "cloud", apiKey: "never" }, { FLYWHEEL_HINDSIGHT_URL: "http://127.0.0.1:9999" });
  try {
    assert.equal(r.asked, 0);
    assert.equal(r.env.FLYWHEEL_HINDSIGHT_API_KEY, undefined);
  } finally {
    r.done();
  }
});

test("onboard with a public address makes an access token, and the link it prints carries it", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    const paths = instancePaths(own, "default");
    const said: string[] = [];
    await runOnboard(
      { instanceId: "default", yes: true, service: false, browser: false, start: true, publicUrl: "https://flywheel.example.com", env: {} },
      { paths, isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null, start: async () => {}, waitForUrl: async () => true, ensureBrowser: skipBrowser, ensureMedia: skipMedia, say: (l) => said.push(l) },
    );
    const token = readAccessToken(paths)!;
    assert.equal(token.length, 43);
    assert.equal(statSync(paths.envFile).mode & 0o777, 0o600);
    assert.ok(said.some((l) => l.includes(`https://flywheel.example.com/?token=${token}`) && l.includes("name your organization")));
  } finally {
    done();
  }
});

test("onboard on this computer alone makes no access token unless a person asks for one", async () => {
  const { home: own, cleanup: done } = tempHome();
  const { home: asked, cleanup: doneAsked } = tempHome();
  try {
    const plain = { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null, start: async () => {}, waitForUrl: async () => true, ensureBrowser: skipBrowser, ensureMedia: skipMedia, say: () => {} };
    await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} }, { ...plain, paths: instancePaths(own, "default") });
    assert.equal(readAccessToken(instancePaths(own, "default")), null);
    let suggested: boolean | undefined;
    await runOnboard(
      { instanceId: "default", yes: false, service: false, browser: false, start: false, env: {} },
      {
        ...plain,
        paths: instancePaths(asked, "default"),
        interactive: true,
        chooseMemory: async () => ({ kind: "embedded" }),
        setUpImages: async () => false, setUpHarnesses: async () => false,
        confirmAccessToken: async (s) => {
          suggested = s;
          return true;
        },
      },
    );
    assert.equal(suggested, false, "with no public address the question suggests no");
    assert.ok(readAccessToken(instancePaths(asked, "default")));
  } finally {
    done();
    doneAsked();
  }
});

test("onboard sets up the browser after the config exists and before it starts, and a failed download stops nothing", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    const paths = instancePaths(own, "default");
    const events: string[] = [];
    const said: string[] = [];
    await runOnboard(
      { instanceId: "default", yes: true, service: false, browser: false, start: true, env: {} },
      {
        paths,
        // A failed Chrome download can otherwise invoke the runner's system package manager.
        exec: async () => ({ code: 127, stdout: "", stderr: "not installed" }),
        isPortFree: async () => true,
        healthy: async () => false,
        harnessLogin: async () => null,
        start: async () => void events.push("start"),
        waitForUrl: async () => true,
        ensureMedia: async () => void events.push("media"),
        ensureBrowser: (p, o) => {
          events.push(existsSync(p.config) ? "browser, with a config" : "browser, with no config");
          return ensureBrowser(p, { ...o, platform: "linux", find: () => null, download: async () => Promise.reject(new Error("socket hang up")) });
        },
        say: (l) => said.push(l),
      },
    );
    assert.deepEqual(events, ["browser, with a config", "start"]);
    assert.match(said.join("\n"), /Could not download Chrome for Testing: socket hang up\./);
    assert.match(said.join("\n"), /flywheel browser install/);
  } finally {
    done();
  }
});

test("onboard --no-media leaves the optional downloads for later and prepares the browser", async () => {
  const { home, cleanup: done } = tempHome();
  const paths = instancePaths(home, "default");
  try {
    let browserPrepared = false;
    await runOnboard(
      { instanceId: "default", yes: true, service: false, browser: false, media: false, start: false, env: {} },
      {
        paths,
        isPortFree: async () => true,
        healthy: async () => false,
        harnessLogin: async () => null,
        ensureBrowser: async () => { browserPrepared = true; },
        ensureMedia: async () => { throw new Error("unexpected media download"); },
        say: () => {},
      },
    );
    assert.equal(browserPrepared, true);
  } finally {
    done();
  }
});

test("onboard --dev does not set up a browser or the media tools", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    let asked = false;
    await runOnboard(
      { instanceId: "dev", yes: true, service: false, browser: false, start: false, dev: true, env: {} },
      { paths: instancePaths(own, "dev"), isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null, ensureBrowser: async () => void (asked = true), ensureMedia: async () => void (asked = true), say: () => {} },
    );
    assert.equal(asked, false);
  } finally {
    done();
  }
});

test("an interactive onboard asks about images before it starts, and --yes does not ask", async () => {
  const { home: own, cleanup: done } = tempHome();
  const { home: quiet, cleanup: doneQuiet } = tempHome();
  try {
    const events: string[] = [];
    const base = { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null, start: async () => void events.push("start"), waitForUrl: async () => true, ensureBrowser: skipBrowser, ensureMedia: async () => void events.push("media"), setUpImages: async () => (events.push("images"), false), say: () => {} };
    await runOnboard(
      { instanceId: "default", yes: false, service: false, browser: false, start: true, env: {} },
      { ...base, paths: instancePaths(own, "default"), interactive: true, chooseMemory: async () => ({ kind: "embedded" }), setUpHarnesses: async () => false, confirmAccessToken: async () => false },
    );
    assert.deepEqual(events, ["images", "start"]);
    events.length = 0;
    await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: true, env: {} }, { ...base, paths: instancePaths(quiet, "default") });
    assert.deepEqual(events, ["start"]);
  } finally {
    done();
    doneQuiet();
  }
});

test("a Gemini key saved on a running instance restarts it, so the server reads the new .env", async () => {
  const { home: own, cleanup: done } = tempHome();
  try {
    const paths = instancePaths(own, "default");
    writeConfig(paths, defaultConfig("default"));
    mkdirSync(paths.run, { recursive: true });
    writeFileSync(paths.pidFile, `${process.pid}\n`);
    let restarted = 0;
    await runOnboard(
      { instanceId: "default", yes: false, service: true, browser: false, start: true, env: {} },
      { paths, interactive: true, harnessLogin: async () => null, setUpHarnesses: async () => false, setUpImages: async () => true, restartService: async () => void (restarted += 1), ensureBrowser: skipBrowser, ensureMedia: skipMedia, say: () => {} },
    );
    assert.equal(restarted, 1);
  } finally {
    done();
  }
});
