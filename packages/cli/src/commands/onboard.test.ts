import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { tempHome } from "../../test/helpers";
import { readConfig } from "../config";
import { instancePaths } from "../home";
import { planOnboard, runOnboard } from "./onboard";

const { home, cleanup } = tempHome();
after(cleanup);

test("planOnboard picks free ports starting at the defaults, the pg0 port above the database's, and reuses a healthy HOS_HINDSIGHT_URL", async () => {
  const plan = await planOnboard(
    { instanceId: "default", env: { HOS_HINDSIGHT_URL: "http://localhost:8888" }, dev: false },
    { isPortFree: async (p) => p !== 4800 && p !== 8888 && p !== 54331, healthy: async (u) => u === "http://localhost:8888", harnessLogin: async () => "claude-code" },
  );
  assert.equal(plan.config.server.port, 4801);
  assert.equal(plan.config.web.port, 3200);
  assert.deepEqual(plan.config.database, { mode: "embedded", port: 54330 });
  assert.equal(plan.config.hindsight.pg0Port, 54332, "the first free port above the control plane's database");
  assert.equal(plan.config.hindsight.mode, "external");
  assert.equal(plan.config.hindsight.url, "http://localhost:8888");
  assert.equal(plan.config.hindsight.llmProvider, "claude-code");
});

test("planOnboard adopts a memory service already answering on 8888 (or HOS_HINDSIGHT_PORT) without HOS_HINDSIGHT_URL, so nothing is downloaded", async () => {
  const probed: string[] = [];
  const healthy = async (u: string) => {
    probed.push(u);
    return u === "http://127.0.0.1:8888";
  };
  const plan = await planOnboard({ instanceId: "default", env: {}, dev: false }, { isPortFree: async () => true, healthy, harnessLogin: async () => null });
  assert.equal(plan.config.hindsight.mode, "external");
  assert.equal(plan.config.hindsight.url, "http://127.0.0.1:8888");
  assert.ok(plan.notes.some((n) => n.includes("http://127.0.0.1:8888") && n.includes("already running")));
  assert.deepEqual(probed, ["http://127.0.0.1:8888"]);
  const other = await planOnboard({ instanceId: "default", env: { HOS_HINDSIGHT_PORT: "8891" }, dev: false }, { isPortFree: async () => true, healthy: async (u) => u === "http://127.0.0.1:8891", harnessLogin: async () => null });
  assert.equal(other.config.hindsight.url, "http://127.0.0.1:8891");
  const none = await planOnboard({ instanceId: "default", env: {}, dev: false }, { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null });
  assert.equal(none.config.hindsight.mode, "managed");
  assert.equal(none.config.hindsight.port, 8888);
});

/**
 * `HOS_HINDSIGHT_MODE=fake` is the documented way to run with memory simulated in memory (CI, offline work on the
 * web app, the scripted install verification). It has to reach the configuration `onboard` writes, or the supervisor
 * would go and download a memory service the operator just said they did not want — and nothing on this machine,
 * the memory service the operator already runs least of all, is probed on the way there.
 */
test("planOnboard writes a fake memory service when HOS_HINDSIGHT_MODE says so, and probes nothing", async () => {
  const probed: string[] = [];
  const plan = await planOnboard(
    { instanceId: "default", env: { HOS_HINDSIGHT_MODE: "fake" }, dev: false },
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
  assert.equal(plan.config.hindsight.mode, "fake");
  assert.deepEqual(probed, []);
  assert.ok(plan.notes.some((n) => n.includes("simulated")));
});

test("planOnboard honours HOS_DATABASE_URL as an external database and the ports a developer's .env names", async () => {
  const plan = await planOnboard(
    { instanceId: "dev", env: { HOS_DATABASE_URL: "postgresql://hos:hos@localhost:5440/hindsight_os", HOS_SERVER_PORT: "4800", HOS_WEB_PORT: "3200" }, dev: true },
    { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null },
  );
  assert.deepEqual(plan.config.database, { mode: "external", url: "postgresql://hos:hos@localhost:5440/hindsight_os" });
  assert.equal(plan.config.hindsight.pg0Port, 54331, "an external database leaves pg0 at the default");
  assert.equal(plan.config.hindsight.mode, "managed");
  assert.equal(plan.config.hindsight.llmProvider, "openai");
  assert.ok(plan.notes.every((n) => !n.includes("hos:hos@")), "the database password is never printed");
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
    say: () => {},
  };
  await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} }, { ...deps, paths });
  assert.ok(existsSync(paths.config));
  assert.ok(existsSync(paths.secretsKey));
  assert.equal(statSync(paths.secretsKey).mode & 0o777, 0o600);
  assert.equal(statSync(paths.config).mode & 0o777, 0o600);
  const first = readConfig(paths)!;
  assert.equal(first.hindsight.llmProvider, "claude-code");
  await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} }, { ...deps, paths, harnessLogin: async () => "openai-codex" });
  assert.equal(readConfig(paths)!.hindsight.llmProvider, "claude-code", "an existing config is preserved");
  assert.deepEqual(started, []);
});

test("runOnboard --yes starts the instance and opens the wizard when it is allowed to", async () => {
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
      say: () => {},
    },
  );
  assert.deepEqual(started, ["starts:bundled"]);
  // The browser is opened from the background wait, not before the supervisor has something to show.
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(opened, [`http://127.0.0.1:${readConfig(paths)!.web.port}/onboarding`]);
});
