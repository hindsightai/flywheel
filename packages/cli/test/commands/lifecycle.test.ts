import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fakeExec, tempHome, type Exec } from "../helpers";
import { childEnv, defaultConfig, isManaged, readConfig, writeConfig, type InstanceConfig, type ManagedHindsight } from "../../src/config";
import { instancePaths } from "../../src/home";
import { listBackups, takeBackup } from "../../src/instance-backup";
import { activateManagedCli, readManifest } from "../../src/managed-install";
import type { Fetch } from "../../src/upgrade-steps";
// The version of this package. A build for the next channel changes it before the tests run.
import { VERSION } from "../../src/version";
import { WEB_HOSTNAME, httpAnswers, webChildEnv, workspaceRoot } from "../../src/commands/start";
import { formatTakenAt, runRollback } from "../../src/commands/rollback";
import { runUninstall } from "../../src/commands/uninstall";
import { managerFor, memoryVersion, moveMemoryService, positiveMinutes, runUpdate, withRestartCommand } from "../../src/commands/update";

/** The memory service block of a config whose memory service runs on this computer. */
function managedMemory(config: InstanceConfig | null | undefined): ManagedHindsight {
  assert.ok(config && isManaged(config), "the memory service runs on this computer");
  return config.hindsight;
}

const { home, cleanup } = tempHome();
after(cleanup);

test("update says what is available and installs nothing when asked only to check", async () => {
  const paths = instancePaths(home, "update");
  const lines: string[] = [];
  const exec = fakeExec({ "npm view @hindsightai/flywheel@latest version": { stdout: "9.9.9\n" } });
  const result = await runUpdate({ instance: "update", check: true }, { paths, exec, say: (l) => lines.push(l) });
  assert.deepEqual(result, { installed: null, latest: "9.9.9", current: VERSION });
  assert.ok(lines.some((l) => l.includes("9.9.9") && l.includes("flywheel update")));
  assert.ok(!exec.calls.some((c) => c.startsWith("npm pack")), "nothing was downloaded");
});

const VIEW_LATEST = "npm view @hindsightai/flywheel@latest version";
const VIEW_NEXT = "npm view @hindsightai/flywheel@next version";
const NO_NEXT = { code: 1, stderr: "npm error code E404\nnpm error 404 No match found for version next\n" };

/** What `update --check` prints and returns for these answers of npm. */
async function checkOnly(instance: string, table: Parameters<typeof fakeExec>[0], channel?: "latest" | "next") {
  const paths = instancePaths(home, instance);
  writeConfig(paths, defaultConfig(instance));
  const lines: string[] = [];
  const exec = fakeExec(table);
  const result = await runUpdate({ instance, check: true, channel }, { paths, exec, say: (l) => lines.push(stripVTControlCharacters(l)) });
  return { lines, result, calls: exec.calls, paths };
}

test("update gives npm's own error when the check fails, and does not say the machine is offline", async () => {
  const { lines, result } = await checkOnly("check-failed", { [VIEW_LATEST]: { code: 1, stderr: "npm error code E500\nnpm error 500 Internal Server Error - GET https://registry.npmjs.org/x\n" } });
  assert.deepEqual(result, { installed: null, latest: null, current: VERSION, exitCode: 1 });
  assert.deepEqual(lines, ["The check for a new version on the latest channel failed.", "npm said: 500 Internal Server Error - GET https://registry.npmjs.org/x"]);
});

test("update says npm did not answer when the check runs out of time", async () => {
  const { lines } = await checkOnly("check-slow", { [VIEW_LATEST]: { code: 124, stderr: "" } });
  assert.deepEqual(lines, ["The check for a new version on the latest channel failed.", "npm did not answer in 30 seconds."]);
});

test("update says to check the connection only when npm's error is about the network", async () => {
  const { lines } = await checkOnly("check-offline", {
    [VIEW_LATEST]: { code: 1, stderr: "npm error code ENOTFOUND\nnpm error syscall getaddrinfo\nnpm error errno ENOTFOUND\nnpm error network request to https://registry.npmjs.org/x failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org\n" },
  });
  assert.deepEqual(lines, [
    "The check for a new version on the latest channel failed.",
    "npm said: network request to https://registry.npmjs.org/x failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org",
    "npm could not reach the package registry. Check that this machine is online, then try again.",
  ]);
});

test("update names the other channel and the command when its own channel has no version", async () => {
  const { lines, result, calls, paths } = await checkOnly("empty-latest", { [VIEW_LATEST]: { stdout: "" }, [VIEW_NEXT]: { stdout: "0.1.1-next.137\n" } });
  assert.deepEqual(result, { installed: null, latest: null, current: VERSION, exitCode: 1 });
  assert.deepEqual(lines, [
    "There is no version on the latest channel yet. The next channel has 0.1.1-next.137.",
    "To install it, run flywheel update --channel next. Later updates then come from the next channel too.",
  ]);
  assert.deepEqual(calls, [VIEW_LATEST, VIEW_NEXT], "each channel is asked once and nothing is downloaded");
  assert.equal(readConfig(paths)?.release?.channel, undefined, "the channel stays as it was");

  const other = await checkOnly("empty-next", { [VIEW_NEXT]: NO_NEXT, [VIEW_LATEST]: { stdout: "0.2.0\n" } }, "next");
  assert.deepEqual(other.lines, [
    "There is no version on the next channel yet. The latest channel has 0.2.0.",
    "To install it, run flywheel update --channel latest. Later updates then come from the latest channel too.",
  ]);
});

test("update says no version is published when neither channel has one", async () => {
  const { lines, result } = await checkOnly("empty-both", { [VIEW_LATEST]: { stdout: "" }, [VIEW_NEXT]: NO_NEXT });
  assert.equal(result.exitCode, 1);
  assert.deepEqual(lines, ["No version of Flywheel is published yet. The latest channel and the next channel are both empty."]);
});

test("update says what it knows when its channel has no version and the check of the other channel fails", async () => {
  const { lines } = await checkOnly("empty-then-failed", { [VIEW_LATEST]: { stdout: "" }, [VIEW_NEXT]: { code: 124, stderr: "" } });
  assert.deepEqual(lines, ["There is no version on the latest channel yet.", "The check for a new version on the next channel failed.", "npm did not answer in 30 seconds."]);
});

test("update names the public registry when npm cannot find the scoped package", async () => {
  const lines: string[] = [];
  const exec = fakeExec({ "npm view @hindsightai/flywheel@latest version": { code: 1, stderr: "npm error code E404\nnpm error 404 Not Found\n" } });
  const result = await runUpdate({ instance: "update", check: true }, { paths: instancePaths(home, "update"), exec, say: (l) => lines.push(l) });
  assert.equal(result.latest, null);
  const text = lines.join("\n");
  assert.ok(text.includes("npm view @hindsightai/flywheel dist-tags --registry=https://registry.npmjs.org"));
  assert.doesNotMatch(text, /token|read:packages/i);
  assert.doesNotMatch(text, /online/);
});

test("update with no flag and no saved channel follows the next channel when the installed version came from it", async (t) => {
  // The manifest belongs to the home, so this test has a home of its own.
  const own = tempHome();
  t.after(own.cleanup);
  const paths = instancePaths(own.home, "installed-next");
  writeConfig(paths, defaultConfig("installed-next"));
  mkdirSync(join(paths.home, "lib"), { recursive: true });
  writeFileSync(join(paths.home, "lib", "manifest.json"), JSON.stringify({ version: "0.1.1-next.138" }));
  const exec = fakeExec({ [VIEW_NEXT]: { stdout: "0.1.1-next.139\n" } });
  const result = await runUpdate({ instance: "installed-next", check: true }, { paths, exec, say: () => {} });
  assert.equal(result.latest, "0.1.1-next.139");
  assert.deepEqual(exec.calls, [VIEW_NEXT], "the latest channel is not asked");
});

test("update --channel next reads the next dist-tag and records the channel in config.json", async () => {
  const paths = instancePaths(home, "channel");
  writeConfig(paths, defaultConfig("channel"));
  const exec = fakeExec({ "npm view @hindsightai/flywheel@next version": { stdout: "0.2.0-next.1\n" } });
  const result = await runUpdate({ instance: "channel", check: true, channel: "next" }, { paths, exec, say: () => {} });
  assert.equal(result.latest, "0.2.0-next.1");
  assert.deepEqual(exec.calls, ["npm view @hindsightai/flywheel@next version"]);
  assert.equal(JSON.parse(readFileSync(paths.config, "utf8")).release.channel, "next");

  const later = fakeExec({ "npm view @hindsightai/flywheel@next version": { stdout: "0.2.0-next.2\n" } });
  await runUpdate({ instance: "channel", check: true }, { paths, exec: later, say: () => {} });
  assert.deepEqual(later.calls, ["npm view @hindsightai/flywheel@next version"], "a later update with no flag uses the recorded channel");
});

test("update --channel next keeps the channel in config.json through the install, so the next plain update asks the same channel", async () => {
  /** The harness with a registry whose next channel has 0.3.0. */
  const onNext = (id: string, o: Parameters<typeof upgradeHarness>[1] = {}) => {
    const h = upgradeHarness(id, o);
    const calls: string[] = [];
    const exec: Exec = async (file, args, options) => {
      const key = [file, ...args].join(" ");
      calls.push(key);
      return key === VIEW_NEXT ? { code: 0, stdout: "0.3.0\n", stderr: "" } : h.deps.exec(file, args, options);
    };
    return { ...h, calls, deps: { ...h.deps, exec } };
  };

  const service = onNext("channel-service");
  assert.equal((await runUpdate({ check: false, yes: true, channel: "next" }, service.deps)).installed, "0.3.0");
  assert.deepEqual(readConfig(service.paths)?.release, { channel: "next" });
  service.calls.length = 0;
  await runUpdate({ check: true }, service.deps);
  assert.deepEqual(service.calls, [VIEW_NEXT], "a later update with no flag asks the next channel");

  const noService = onNext("channel-no-service", { service: "none" });
  assert.equal((await runUpdate({ check: false, yes: true, channel: "next" }, noService.deps)).installed, "0.3.0");
  assert.deepEqual(readConfig(noService.paths)?.release, { channel: "next" });

  // The new version does not start and there is no backup, so update writes the old config.json again.
  const failed = onNext("channel-failed", { healthyStarts: [false, true] });
  const result = await runUpdate({ check: false, yes: true, channel: "next", skipBackup: true }, failed.deps);
  assert.equal(result.installed, null);
  assert.deepEqual(readConfig(failed.paths)?.release, { channel: "next" });

  // With a backup, the restore brings config.json back, and the channel is still the one the person chose.
  const restored = onNext("channel-restored", { healthyStarts: [false, true] });
  assert.equal((await runUpdate({ check: false, yes: true, channel: "next" }, restored.deps)).restored, true);
  assert.deepEqual(readConfig(restored.paths)?.release, { channel: "next" });
});

test("update never goes backwards, and names rollback for an older version", async () => {
  const paths = instancePaths(home, "older");
  writeConfig(paths, defaultConfig("older"));
  const same: string[] = [];
  const equal = await runUpdate({ instance: "older", check: false }, { paths, exec: fakeExec({ "npm view @hindsightai/flywheel@latest version": { stdout: `${VERSION}\n` } }), say: (l) => same.push(l) });
  assert.equal(equal.installed, null);
  assert.deepEqual(same, [`Flywheel ${VERSION} is the newest version on the latest channel.`]);

  const lower: string[] = [];
  const exec = fakeExec({ "npm view @hindsightai/flywheel@latest version": { stdout: "0.0.9\n" } });
  const older = await runUpdate({ instance: "older", check: false }, { paths, exec, say: (l) => lower.push(l) });
  assert.equal(older.installed, null);
  assert.ok(lower.join("\n").includes(`${VERSION} is the newest`));
  assert.match(lower.join("\n"), /flywheel rollback/);
  assert.ok(!exec.calls.some((c) => c.startsWith("npm pack")), "nothing was downloaded");
});

/** The promise of `uninstall`: nothing starts at login any more, and a company is never deleted by surprise. */
test("uninstall removes the service and the program, and keeps the instance unless purged", async () => {
  const paths = instancePaths(home, "gone");
  writeConfig(paths, defaultConfig("gone"));
  mkdirSync(paths.bin, { recursive: true });
  writeFileSync(paths.managedCli, "#!/bin/sh\n");
  mkdirSync(join(paths.home, "lib", "0.1.0"), { recursive: true });
  // Both managers are scripted so the assertion below holds wherever the suite runs.
  const exec = fakeExec({ "launchctl bootout gui/501/io.hindsightai.flywheel.gone": {}, "launchctl disable gui/501/io.hindsightai.flywheel.gone": {}, "systemctl --user show-environment": {}, "systemctl --user disable --now flywheel-gone.service": {}, "systemctl --user daemon-reload": {} });
  const lines: string[] = [];
  await runUninstall({ instance: "gone", purge: false }, { paths, userHome: home, exec, say: (l) => lines.push(l), stop: async () => undefined });
  assert.ok(
    exec.calls.some((c) => /launchctl bootout|systemctl --user disable --now/.test(c)),
    "whatever this platform starts things with is told to stop starting this one",
  );
  assert.ok(!existsSync(paths.managedCli));
  assert.ok(!existsSync(join(paths.home, "lib")));
  assert.ok(existsSync(paths.config), "the company's own directory is left alone");
  assert.ok(lines.some((l) => l.includes("--purge")));

  await runUninstall({ instance: "gone", purge: true }, { paths, userHome: home, exec, say: (l) => lines.push(l), stop: async () => undefined });
  assert.ok(!existsSync(paths.root));
  assert.ok(exec.calls.some((c) => c.startsWith("uvx --from pg0-embedded pg0 drop")), "the memory service's own data goes too");
});

/**
 * Both halves of the address the operator is sent to. `127.0.0.1` as the host would come back out of Next's own URL
 * parser as `localhost`, every next-intl rewrite would look like a rewrite to another server, and every page would
 * answer 307 to itself; an ambient PORT or HOSTNAME would move the web app off the port that was probed and printed.
 */
test("the web child is pinned to the configured port and to the one host name Next's URL parser leaves alone", () => {
  const paths = instancePaths(home, "web");
  const config = { ...defaultConfig("web"), web: { port: 3456 } };
  const env = webChildEnv(config, childEnv(paths, config, { PORT: "9999", HOSTNAME: "a-laptop.local" }));
  assert.equal(env.PORT, "3456");
  assert.equal(env.HOSTNAME, WEB_HOSTNAME);
  assert.equal(WEB_HOSTNAME, "localhost");
});

/**
 * `localhost` is both loopback addresses, and a listening socket gets exactly one of them. Without this the web app
 * binds ::1 on macOS, which is neither the address this command probes nor the one it prints.
 */
test("the web child resolves its host name to IPv4, whatever the operator's NODE_OPTIONS said", () => {
  const paths = instancePaths(home, "web");
  const config = defaultConfig("web");
  const plain = webChildEnv(config, childEnv(paths, config, {}));
  assert.equal(plain.NODE_OPTIONS, "--dns-result-order=ipv4first");
  const inherited = webChildEnv(config, childEnv(paths, config, { NODE_OPTIONS: "--max-old-space-size=2048 --dns-result-order=verbatim" }));
  assert.equal(inherited.NODE_OPTIONS, "--max-old-space-size=2048 --dns-result-order=verbatim --dns-result-order=ipv4first");
});

/**
 * On the development path the web child is `next dev`, which reads neither HOSTNAME nor any other environment
 * variable for its address and binds every interface when nothing names one. The host belongs in the script the
 * supervisor runs, so it is asserted here rather than trusted.
 */
test("the web app's own scripts name the host they listen on", () => {
  const pkg = JSON.parse(readFileSync(join(workspaceRoot(), "apps/web/package.json"), "utf8")) as { scripts: Record<string, string> };
  for (const name of ["dev", "start", "e2e:web"]) {
    assert.match(pkg.scripts[name]!, new RegExp(`-H ${WEB_HOSTNAME}\\b`), `the ${name} script must bind ${WEB_HOSTNAME}, not every interface`);
  }
});

test("the web app counts as started when it redirects, and not when nothing listens", async () => {
  // The landing page answers 307 and points at itself until the language is settled, so a readiness check that
  // insisted on 200 — or that followed the redirect — would call a perfectly healthy web app dead.
  const server = createServer((_req, res) => {
    res.writeHead(307, { location: "/" });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    assert.equal(await httpAnswers(`http://127.0.0.1:${port}/`), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert.equal(await httpAnswers(`http://127.0.0.1:${port}/`), false);
});

/**
 * One instance with an installed version, a fake registry, a fake server and a fake service. `events` records each
 * step in the order it happened, across all of them.
 */
function upgradeHarness(id: string, o: { service?: "running" | "stopped" | "none"; healthyStarts?: boolean[]; runs?: number[]; database?: "embedded" | "external"; supervisorRunning?: boolean; download?: "fails"; memory?: { memoryPackage: string; memoryImage: string }; browser?: "ok" | "pull fails" | "run fails"; hindsight?: Partial<ReturnType<typeof defaultConfig>["hindsight"]>; reportsVersion?: string; startThrowsOn?: string; stopThrows?: boolean; contractSince?: string } = {}) {
  const userHome = join(home, `upgrade-${id}`);
  const paths = instancePaths(join(userHome, ".flywheel"), id);
  const base = defaultConfig(id);
  const withDb = o.database === "external" ? { ...base, database: { mode: "external" as const, url: "postgresql://db.example.com/flywheel" } } : base;
  const withBrowser = o.browser ? { ...withDb, browser: { image: "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full" } } : withDb;
  const config = { ...withBrowser, hindsight: { ...withBrowser.hindsight, ...o.hindsight } };
  writeConfig(paths, config);
  if (o.browser) writeFileSync(paths.envFile, `FLYWHEEL_BROWSER_RELAY_URL=http://127.0.0.1:9222\nFLYWHEEL_BROWSER_RELAY_TOKEN=${"a".repeat(64)}\n`);
  mkdirSync(paths.postgres, { recursive: true, mode: 0o700 });
  writeFileSync(join(paths.postgres, "PG_VERSION"), "18\n");
  const memory = join(userHome, ".pg0", "instances", config.hindsight.pg0Instance, "data");
  mkdirSync(memory, { recursive: true });
  writeFileSync(join(memory, "PG_VERSION"), "18\n");
  // 0.2.1 is the installed version.
  const lib = join(paths.home, "lib", "0.2.1", "dist");
  mkdirSync(lib, { recursive: true });
  writeFileSync(join(lib, "index.js"), "");
  activateManagedCli(paths, "0.2.1");

  const events: string[] = [];
  const shimVersion = () => readFileSync(paths.managedCli, "utf8").match(/lib\/([^/]+)\/dist/)?.[1];
  const registry = fakeExec({
    "npm view @hindsightai/flywheel@latest version": { stdout: "0.3.0\n" },
    "npm view @hindsightai/flywheel@0.3.0 releaseNotes --json": { stdout: JSON.stringify(["Agents keep their notes between runs."]) },
  });
  const exec: Exec = async (file, args, options) => {
    const key = [file, ...args].join(" ");
    if (key === "npm pack @hindsightai/flywheel@0.3.0 --json") {
      events.push("download");
      if (o.download === "fails") return { code: 1, stdout: "", stderr: "npm error 404 Not Found" };
      writeFileSync(join(options!.cwd!, "flywheel-0.3.0.tgz"), "");
      return { code: 0, stdout: JSON.stringify([{ filename: "flywheel-0.3.0.tgz" }]), stderr: "" };
    }
    if (file === "tar") {
      mkdirSync(join(options!.cwd!, "package", "dist"), { recursive: true });
      writeFileSync(join(options!.cwd!, "package", "dist", "index.js"), "");
      writeFileSync(join(options!.cwd!, "package", "package.json"), JSON.stringify({ name: "@hindsightai/flywheel", version: "0.3.0", flywheel: { browserRepository: "ghcr.io/hindsightai/flywheel-browser", ...o.memory, ...(o.contractSince ? { contractSince: o.contractSince } : {}) } }));
      return { code: 0, stdout: "", stderr: "" };
    }
    if (file === "docker" && args[0] === "pull") {
      events.push(`pull ${args[1]}`);
      return o.browser === "pull fails" ? { code: 1, stdout: "", stderr: "Error response from daemon: denied" } : { code: 0, stdout: "", stderr: "" };
    }
    if (file === "docker" && args[0] === "rm") return { code: 0, stdout: "", stderr: "" };
    if (file === "docker" && args[0] === "run" && args.includes("-d")) {
      const image = args.at(-1)!;
      events.push(`browser ${image}`);
      return o.browser === "run fails" && image.includes("0.3.0") ? { code: 125, stdout: "", stderr: "docker: port is taken" } : { code: 0, stdout: "abc\n", stderr: "" };
    }
    return registry(file, args, options);
  };

  const runs = [...(o.runs ?? [0])];
  const healthyStarts = [...(o.healthyStarts ?? [true])];
  let healthyNow = true;
  const api = `http://127.0.0.1:${config.server.port}`;
  // The server answers only while the service runs. After a start, it answers once its first health check has come
  // back, the way a real server boots.
  let booting = false;
  const fetch: Fetch = async (url, init) => {
    const method = init?.method ?? "GET";
    if (!active) throw new TypeError("fetch failed");
    if (booting) {
      if (url === `${api}/api/v1/health`) booting = false;
      throw new TypeError("fetch failed");
    }
    if (url === `${api}/api/v1/instance`) return Response.json({ provides: {}, version: o.reportsVersion ?? shimVersion() });
    if (url === `${api}/api/v1/instance/harnesses`) return Response.json({ items: [], recommended: null });
    if (url === `${api}/api/v1/instance/task-drain`) {
      events.push(method === "POST" ? "drain" : "end drain");
      return Response.json({});
    }
    if (url === `${api}/api/v1/instance/lifecycle`) {
      const n = runs.length > 1 ? runs.shift()! : runs[0]!;
      return Response.json({ runningRuns: n, queuedRuns: 0 });
    }
    if (url === `${api}/api/v1/health`) {
      if (!healthyNow) return Response.json({ status: "degraded", postgres: { ok: false, latencyMs: 0, error: "relation does not exist" } });
      return Response.json({ status: "ok", postgres: { ok: true, latencyMs: 1 } });
    }
    return new Response(null, { status: 200 });
  };
  const service = o.service ?? "running";
  let active = service === "running";
  const manager = {
    name: `flywheel-${id}.service`,
    status: async () => ({ platform: "systemd" as const, name: `flywheel-${id}.service`, installed: service !== "none", active, pid: null, definitionPath: "/p" }),
    stop: async () => {
      events.push(`stop (shim ${shimVersion()})`);
      if (o.stopThrows) throw new Error("Could not stop the unit: Job for the unit failed");
      active = false;
    },
    start: async () => {
      events.push(`start (shim ${shimVersion()})`);
      if (o.startThrowsOn === shimVersion()) throw new Error("Job for the unit failed because the control process exited");
      if (!active) booting = true;
      active = true;
      healthyNow = healthyStarts.length > 1 ? healthyStarts.shift()! : healthyStarts[0]!;
    },
  };
  const signals = new EventEmitter();
  const exits: number[] = [];
  let t = 0;
  const lines: string[] = [];
  const deps = {
    paths,
    exec,
    say: (l: string) => lines.push(l),
    userHome,
    fetch,
    clock: { now: () => t, sleep: async (ms: number) => void (t += ms) },
    manager: service === "none" ? null : manager,
    serviceInstalled: async () => service !== "none",
    supervisorRunning: () => o.supervisorRunning ?? false,
    freeBytes: () => 1e12,
    rehearse: async () => void events.push("rehearse"),
    installDependencies: () => void events.push("npm install"),
    copy: (from: string, to: string) => {
      events.push(`copy (shim ${shimVersion()})`);
      cpSync(from, to, { recursive: true });
    },
    confirm: async (question: string) => {
      events.push(`ask: ${question}`);
      return true;
    },
    signals,
    exit: (code: number) => void exits.push(code),
    // No test downloads a browser. The browser step has its own tests in browser-install.test.ts.
    ensureBrowser: async () => {},
    ensureMedia: async () => {},
  };
  return { paths, config, userHome, events, lines, deps, shimVersion, signals, exits };
}

test("update prints the version and the release notes before the download, and asks for a yes", async () => {
  const h = upgradeHarness("ask");
  const refused = await runUpdate({ check: false }, { ...h.deps, confirm: async () => false });
  assert.equal(refused.installed, null);
  assert.deepEqual(h.lines.slice(0, 3), ["Flywheel 0.3.0 is available. You have 0.2.1.", "What changes:", "  Agents keep their notes between runs."]);
  assert.ok(!h.events.includes("download"), "a no downloads nothing");

  await runUpdate({ check: false }, h.deps);
  assert.ok(h.events[0]!.startsWith("ask: "), "the question comes before the download");
  const h2 = upgradeHarness("yes");
  await runUpdate({ check: false, yes: true }, h2.deps);
  assert.ok(!h2.events.some((e) => e.startsWith("ask")), "--yes skips the question");
});

test("update downloads and installs before the drain, drains before the stop, and copies the data before the shim changes", async () => {
  const h = upgradeHarness("order", { runs: [2, 1, 0] });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.installed, "0.3.0");
  assert.deepEqual(h.events, ["download", "npm install", "drain", "stop (shim 0.2.1)", "copy (shim 0.2.1)", "copy (shim 0.2.1)", "start (shim 0.3.0)", "end drain"]);
  assert.deepEqual(h.lines.slice(3), [
    "Downloading 0.3.0",
    "Waiting for 2 agent runs to finish. New work waits until the update is done.",
    "Waiting for 1 agent run to finish. New work waits until the update is done.",
    "Stopping Flywheel",
    `Backing up your data to ${listBackups(h.paths)[0]!.dir}`,
    "Starting 0.3.0",
    "Flywheel 0.3.0 is running. Your agents start work again now.",
    "Workers check installed harnesses and model choices on upgrade.",
    "No installed harness has been reported by an execution worker.",
  ]);
  assert.equal(readManifest(h.paths)?.previous, "0.2.1");
});

test("a download failure touches nothing: no drain and no stop", async () => {
  const h = upgradeHarness("no-download", { download: "fails" });
  await assert.rejects(runUpdate({ check: false, yes: true }, h.deps), /could not download/);
  assert.deepEqual(h.events, ["download"]);
  assert.equal(h.shimVersion(), "0.2.1");
});

test("with no service, update activates the version, prints the start command, and takes no backup while the database runs", async () => {
  const h = upgradeHarness("no-service", { service: "none", supervisorRunning: true });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.installed, "0.3.0");
  assert.equal(h.shimVersion(), "0.3.0");
  assert.deepEqual(listBackups(h.paths), []);
  assert.ok(!h.events.includes("drain"));
  const text = h.lines.join("\n");
  assert.match(text, /No backup was taken/);
  assert.match(text, /flywheel start/);
});

test("--no-wait skips the wait, and says that running work stops", async () => {
  const h = upgradeHarness("no-wait", { runs: [3] });
  await runUpdate({ check: false, yes: true, wait: false }, h.deps);
  assert.deepEqual(h.events.slice(2, 4), ["drain", "stop (shim 0.2.1)"]);
  assert.ok(!h.lines.some((l) => l.startsWith("Waiting for")));
  assert.ok(h.lines.some((l) => /running work stops/i.test(l)));
});

test("a failed health check restores the backup, points the shim back, starts the old version, and ends the drain", async () => {
  const h = upgradeHarness("fails", { healthyStarts: [false, true] });
  writeConfig(h.paths, { ...h.config, release: { channel: "latest" } });
  const backupBefore = readFileSync(h.paths.config, "utf8");
  const deps = {
    ...h.deps,
    // The new version changes the database before it fails.
    manager: { ...h.deps.manager!, start: async () => {
      await h.deps.manager!.start();
      if (h.shimVersion() === "0.3.0") writeFileSync(join(h.paths.postgres, "PG_VERSION"), "19\n");
    } },
  };
  const result = await runUpdate({ check: false, yes: true }, deps);
  assert.equal(result.installed, null);
  assert.equal(result.restored, true);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "18\n", "the data is the backup's");
  assert.equal(readFileSync(h.paths.config, "utf8"), backupBefore);
  assert.equal(readManifest(h.paths)?.version, "0.2.1");
  assert.equal(readManifest(h.paths)?.previous, undefined, "the manifest is as it was before the update");
  // The restore copies the two directories back after the stop.
  assert.deepEqual(h.events.slice(-6), ["start (shim 0.3.0)", "stop (shim 0.3.0)", "copy (shim 0.3.0)", "copy (shim 0.3.0)", "start (shim 0.2.1)", "end drain"]);
  assert.deepEqual(h.lines.slice(-3), [
    "0.3.0 did not start: the server cannot reach its database: relation does not exist",
    "Restoring your data from the backup, and starting 0.2.1",
    `Flywheel 0.2.1 is running again. Nothing was lost. The log is at ${join(h.paths.logs, "server.log")}.`,
  ]);
});

test("a healthy start prunes old versions and backups to 3", async () => {
  const h = upgradeHarness("prune");
  for (const v of ["0.1.0", "0.1.1", "0.2.0"]) mkdirSync(join(h.paths.home, "lib", v, "dist"), { recursive: true });
  for (const v of ["0.1.0", "0.1.1", "0.2.0"]) {
    const dir = join(h.paths.root, "upgrade-backups", `${v}-x`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: v, takenAt: `2026-01-0${v.length}T00:00:0${v.at(-1)}.000Z` }));
  }
  await runUpdate({ check: false, yes: true }, h.deps);
  assert.deepEqual(readdirSync(join(h.paths.home, "lib")).sort(), ["0.2.0", "0.2.1", "0.3.0", "manifest.json"]);
  assert.equal(listBackups(h.paths).length, 3);
  assert.equal(listBackups(h.paths)[0]!.version, "0.2.1");
});

test("an external database refuses without --skip-backup", async () => {
  const h = upgradeHarness("external", { database: "external" });
  await assert.rejects(runUpdate({ check: false, yes: true }, h.deps), /--skip-backup/);
  assert.deepEqual(h.events, []);
  const skipped = await runUpdate({ check: false, yes: true, skipBackup: true }, h.deps);
  assert.equal(skipped.installed, "0.3.0");
  assert.deepEqual(listBackups(h.paths), []);
});

test("update --media sets up the browser and the media tools after the download and before the stop, and a failure stops nothing", async () => {
  const h = upgradeHarness("browser-step");
  const result = await runUpdate({ check: false, yes: true, media: true }, { ...h.deps, ensureBrowser: async (_paths, o) => {
    h.events.push("browser");
    o.say("Could not download Chrome for Testing: socket hang up.");
  }, ensureMedia: async () => void h.events.push("media") });
  assert.equal(result.installed, "0.3.0");
  assert.deepEqual(h.events.slice(0, 5), ["download", "npm install", "browser", "media", "drain"]);
  assert.ok(h.events.includes("start (shim 0.3.0)"));
});

test("a default update completes without a host media installation", async () => {
  const h = upgradeHarness("defer-media");
  const result = await runUpdate({ check: false, yes: true }, {
    ...h.deps, ensureMedia: async () => assert.fail("unexpected host media installation"),
  });
  assert.equal(result.installed, "0.3.0");
  assert.ok(h.events.includes("start (shim 0.3.0)"));
});

test("update refuses when more than one instance in the home has a service, and names them", async () => {
  const h = upgradeHarness("one");
  writeConfig(instancePaths(h.paths.home, "two"), defaultConfig("two"));
  await assert.rejects(runUpdate({ check: false, yes: true }, h.deps), /one, two/);
  assert.deepEqual(h.events, []);
});

test("a wait that reaches its limit leaves the service running on the old version", async () => {
  const h = upgradeHarness("limit", { runs: [2] });
  await assert.rejects(runUpdate({ check: false, yes: true, waitMinutes: 1 }, h.deps), /2 agent runs still run after 1 minute\./);
  assert.deepEqual(h.events, ["download", "npm install", "drain", "end drain"]);
  assert.equal(h.shimVersion(), "0.2.1");
});

const NEXT_MEMORY = { memoryPackage: "hindsight-api==1.3.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.3.0" };

test("update moves the memory service to the new release's version, with the shim swap, and says so", async () => {
  const h = upgradeHarness("memory", { memory: NEXT_MEMORY });
  const before = managedMemory(readConfig(h.paths));
  assert.equal(before.package, "hindsight-api==1.2.0");
  await runUpdate({ check: false, yes: true }, h.deps);
  const after = managedMemory(readConfig(h.paths));
  assert.equal(after.package, "hindsight-api==1.3.0");
  assert.equal(after.image, "ghcr.io/vectorize-io/hindsight:1.3.0");
  assert.equal(h.lines.filter((l) => l === "The memory service moves from 1.2.0 to 1.3.0.").length, 1);
  const backup = JSON.parse(readFileSync(join(listBackups(h.paths)[0]!.dir, "config.json"), "utf8"));
  assert.equal(backup.hindsight.package, "hindsight-api==1.2.0", "the backup holds the old value, so a restore brings it back");
});

test("update keeps a memory service version set by hand, and says so in one line", async () => {
  const h = upgradeHarness("memory-own", { memory: NEXT_MEMORY, hindsight: { package: "hindsight-api==1.0.5" } });
  await runUpdate({ check: false, yes: true }, h.deps);
  const after = managedMemory(readConfig(h.paths));
  assert.equal(after.package, "hindsight-api==1.0.5");
  assert.equal(after.image, "ghcr.io/vectorize-io/hindsight:1.3.0", "the image was the default, so it moves");
  assert.equal(h.lines.filter((l) => l.includes("hindsight-api==1.0.5")).length, 1);
  assert.ok(h.lines.some((l) => l === "You set the memory service to hindsight-api==1.0.5 by hand, so it stays. This release uses hindsight-api==1.3.0."));
});

test("a failed update brings the old memory service version back", async () => {
  const h = upgradeHarness("memory-fails", { memory: NEXT_MEMORY, healthyStarts: [false, true] });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.restored, true);
  assert.equal(managedMemory(readConfig(h.paths)).package, "hindsight-api==1.2.0");
  const noBackup = upgradeHarness("memory-fails-skip", { memory: NEXT_MEMORY, healthyStarts: [false, true] });
  await runUpdate({ check: false, yes: true, skipBackup: true }, noBackup.deps);
  assert.equal(managedMemory(readConfig(noBackup.paths)).package, "hindsight-api==1.2.0", "with no backup, the old config.json is written back");
});

test("update pulls the new browser image before the drain, and replaces the container after the health check", async () => {
  const h = upgradeHarness("browser", { browser: "ok" });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.installed, "0.3.0");
  const image = "ghcr.io/hindsightai/flywheel-browser:0.3.0-full";
  assert.deepEqual(h.events, ["download", "npm install", `pull ${image}`, "drain", "stop (shim 0.2.1)", "copy (shim 0.2.1)", "copy (shim 0.2.1)", "start (shim 0.3.0)", `browser ${image}`, "end drain"]);
  assert.deepEqual(readConfig(h.paths)?.browser, { image });
  const backup = JSON.parse(readFileSync(join(listBackups(h.paths)[0]!.dir, "config.json"), "utf8"));
  assert.equal(backup.browser.image, "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full");
});

test("a failed browser pull stops nothing and names docker login ghcr.io", async () => {
  const h = upgradeHarness("browser-denied", { browser: "pull fails" });
  await assert.rejects(runUpdate({ check: false, yes: true }, h.deps), /docker login ghcr\.io/);
  assert.deepEqual(h.events, ["download", "npm install", "pull ghcr.io/hindsightai/flywheel-browser:0.3.0-full"]);
  assert.equal(h.shimVersion(), "0.2.1");
});

test("with no browser in config.json, update does nothing to the browser", async () => {
  const h = upgradeHarness("no-browser");
  await runUpdate({ check: false, yes: true }, h.deps);
  assert.ok(!h.events.some((e) => e.startsWith("pull") || e.startsWith("browser")));
  assert.equal(readConfig(h.paths)?.browser, undefined);
});

test("a failed update leaves the old browser in place", async () => {
  const h = upgradeHarness("browser-fails", { browser: "ok", healthyStarts: [false, true] });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.restored, true);
  assert.ok(!h.events.some((e) => e.startsWith("browser")));
  assert.equal(readConfig(h.paths)?.browser?.image, "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full");
});

test("when the new browser does not start, the old one starts again and the update keeps the new version", async () => {
  const h = upgradeHarness("browser-run-fails", { browser: "run fails" });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.installed, "0.3.0");
  const old = "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full";
  assert.deepEqual(h.events.filter((e) => e.startsWith("browser")), ["browser ghcr.io/hindsightai/flywheel-browser:0.3.0-full", `browser ${old}`]);
  assert.equal(readConfig(h.paths)?.browser?.image, old);
  assert.ok(h.lines.some((l) => l.includes("port is taken") && l.includes(old)));
});

test("an install on the old release's hindsight-api 1.0.0 moves to 1.2.0, with or without an image in config.json", () => {
  const old = { memoryPackage: "hindsight-api==1.0.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.0.0" };
  const pinned = { memoryPackage: "hindsight-api==1.2.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.2.0" };
  const base = defaultConfig("old-memory");
  const config = { ...base, hindsight: { ...base.hindsight, package: old.memoryPackage, image: old.memoryImage } };
  const moved = moveMemoryService(config, old, pinned);
  assert.equal(managedMemory(moved.config).package, "hindsight-api==1.2.0");
  assert.equal(managedMemory(moved.config).image, "ghcr.io/vectorize-io/hindsight:1.2.0");
  assert.deepEqual(moved.lines, ["The memory service moves from 1.0.0 to 1.2.0."]);
  const { image: _, ...noImage } = config.hindsight;
  const fromNoImage = moveMemoryService({ ...config, hindsight: noImage }, old, pinned);
  assert.equal(managedMemory(fromNoImage.config).image, "ghcr.io/vectorize-io/hindsight:1.2.0", "a config with no image follows the release");
});

test("moveMemoryService leaves a memory service on another computer, and a simulated one, as they are", () => {
  const base = defaultConfig("memory-elsewhere");
  const from = { memoryPackage: "hindsight-api==1.0.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.0.0" };
  for (const hindsight of [{ mode: "external" as const, url: "https://api.hindsight.vectorize.io" }, { mode: "fake" as const }]) {
    const config = { ...base, hindsight };
    assert.deepEqual(moveMemoryService(config, from, NEXT_MEMORY), { config, lines: [] });
  }
});

test("update from a config.json with no memory image writes the new release's image", async () => {
  const h = upgradeHarness("memory-no-image", { memory: NEXT_MEMORY, hindsight: { image: undefined } });
  assert.equal(managedMemory(readConfig(h.paths)).image, undefined);
  await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(managedMemory(readConfig(h.paths)).image, "ghcr.io/vectorize-io/hindsight:1.3.0");
});

test("a release value with no exact version is named whole in the message", () => {
  const base = defaultConfig("loose");
  const from = { memoryPackage: "hindsight-api>=1.0", memoryImage: base.hindsight.image! };
  const config = { ...base, hindsight: { ...base.hindsight, package: "hindsight-api>=1.0" } };
  assert.equal(memoryVersion("hindsight-api>=1.0"), "hindsight-api>=1.0");
  assert.equal(memoryVersion("hindsight-api==1.2.0"), "1.2.0");
  assert.deepEqual(moveMemoryService(config, from, { ...from, memoryPackage: "hindsight-api==1.3.0" }).lines, ["The memory service moves from hindsight-api>=1.0 to 1.3.0."]);
});

test("with no service and Flywheel in a terminal, update leaves the browser alone and names browser start", async () => {
  const h = upgradeHarness("no-service-browser-running", { service: "none", supervisorRunning: true, browser: "ok" });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.installed, "0.3.0");
  assert.ok(!h.events.some((e) => e.startsWith("browser")), "no container is replaced");
  assert.equal(readConfig(h.paths)?.browser?.image, "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full");
  assert.ok(h.lines.includes("After the restart, run `flywheel browser start` to move the browser to 0.3.0."));
});

test("with no service and nothing running, update moves the browser after the shim swap", async () => {
  const h = upgradeHarness("no-service-browser", { service: "none", browser: "ok" });
  await runUpdate({ check: false, yes: true }, h.deps);
  const image = "ghcr.io/hindsightai/flywheel-browser:0.3.0-full";
  assert.deepEqual(h.events.filter((e) => e.startsWith("browser")), [`browser ${image}`]);
  assert.equal(readConfig(h.paths)?.browser?.image, image);
});

/** An exec that answers `tar -xzOf` with the package.json of a local tarball, and passes every other call on. */
function tarballExec(h: ReturnType<typeof upgradeHarness>, manifest: Record<string, unknown>) {
  const calls: string[] = [];
  const exec: Exec = async (file, args, options) => {
    calls.push([file, ...args].join(" "));
    if (file === "tar" && args[0] === "-xzOf") return { code: 0, stdout: JSON.stringify(manifest), stderr: "" };
    return h.deps.exec(file, args, options);
  };
  return { exec, calls };
}

test("update --from-tarball reads the version and the notes from the file, and asks npm nothing", async () => {
  const h = upgradeHarness("from-tarball");
  const file = join(h.userHome, "flywheel-0.3.0.tgz");
  writeFileSync(file, "");
  const t = tarballExec(h, { name: "@hindsightai/flywheel", version: "0.3.0", releaseNotes: ["Runs keep their logs."] });
  const result = await runUpdate({ check: false, yes: true, fromTarball: file }, { ...h.deps, exec: t.exec });
  assert.equal(result.installed, "0.3.0");
  assert.deepEqual(t.calls.filter((c) => c.startsWith("npm")), [], "no registry call");
  assert.ok(t.calls.includes(`tar -xzf ${file}`));
  assert.deepEqual(h.lines.slice(0, 4), ["Flywheel 0.3.0 is available. You have 0.2.1.", "What changes:", "  Runs keep their logs.", `Unpacking ${file}`]);
  assert.equal(h.shimVersion(), "0.3.0");
  assert.equal(readManifest(h.paths)?.previous, "0.2.1");
});

test("update --from-tarball changes nothing for a tarball that is not newer, a missing file, or a file with no version", async () => {
  const h = upgradeHarness("from-tarball-older");
  const file = join(h.userHome, "flywheel-0.2.1.tgz");
  writeFileSync(file, "");
  const same = tarballExec(h, { version: "0.2.1" });
  const result = await runUpdate({ check: false, yes: true, fromTarball: file }, { ...h.deps, exec: same.exec });
  assert.equal(result.installed, null);
  assert.deepEqual(h.lines, [`${file} holds 0.2.1. Flywheel 0.2.1 is the same or newer, so nothing changed.`]);
  assert.equal(h.shimVersion(), "0.2.1");

  await assert.rejects(runUpdate({ check: false, yes: true, fromTarball: join(h.userHome, "absent.tgz") }, h.deps), /There is no file at .*absent\.tgz/);
  const broken = tarballExec(h, { name: "x" });
  await assert.rejects(runUpdate({ check: false, yes: true, fromTarball: file }, { ...h.deps, exec: broken.exec }), /holds no version that update can compare/);
  assert.deepEqual(h.events, [], "nothing was drained, stopped or copied");
});

test("with a restart command, update and rollback use it in place of a service manager", async () => {
  const h = upgradeHarness("restart-command");
  const exec = fakeExec({ "sh -c start-it": {} });
  const deps = withRestartCommand(h.paths, "start-it", { ...h.deps, exec });
  const manager = await managerFor(h.paths, deps, exec);
  assert.equal((await manager!.status()).platform, "command");
  await manager!.start();
  assert.deepEqual(exec.calls, ["sh -c start-it"]);
  assert.equal(await deps.serviceInstalled!(h.paths.instanceId), true, "this instance has the command as its service");
  assert.equal(await deps.serviceInstalled!("other"), false);
  assert.equal(withRestartCommand(h.paths, undefined, h.deps), h.deps, "with no command the deps do not change");
});

test("when the service says the new version's process is gone, update restores at once with that reason", async () => {
  const h = upgradeHarness("gone", { healthyStarts: [false, true] });
  const manager = await managerFor(h.paths, h.deps, h.deps.exec);
  const exited = async () => (h.shimVersion() === "0.3.0" ? "Flywheel stopped after the start" : null);
  const result = await runUpdate({ check: false, yes: true }, { ...h.deps, manager: { ...manager!, exited } });
  assert.equal(result.restored, true);
  assert.ok(h.lines.includes("0.3.0 did not start: Flywheel stopped after the start"));
  assert.equal(h.shimVersion(), "0.2.1");
});

test("when the old browser cannot start again either, config.json still names the old image", async () => {
  const h = upgradeHarness("browser-no-profile", { browser: "run fails" });
  const seccompProfile = (dir?: string) => {
    if (dir) return "/profile/seccomp.json";
    throw new Error("The browser's seccomp profile is missing");
  };
  const result = await runUpdate({ check: false, yes: true }, { ...h.deps, seccompProfile });
  assert.equal(result.installed, "0.3.0");
  assert.equal(readConfig(h.paths)?.browser?.image, "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full");
  assert.ok(h.lines.some((l) => l.includes("seccomp profile is missing") && l.includes("flywheel browser start")));
  assert.equal(h.events.at(-1), "end drain");
});

/** An instance that updated from 0.2.1 to 0.3.0: 0.3.0 runs, and a backup from 0.2.1 waits. */
async function updatedHarness(id: string, o: Parameters<typeof upgradeHarness>[1] = {}) {
  const h = upgradeHarness(id, o);
  await runUpdate({ check: false, yes: true, skipBackup: o.database === "external" }, h.deps);
  assert.equal(h.shimVersion(), "0.3.0");
  // 0.3.0 changes the data after the update.
  writeFileSync(join(h.paths.postgres, "PG_VERSION"), "19\n");
  h.events.length = 0;
  h.lines.length = 0;
  return h;
}

test("rollback finds the previous version and the newest backup taken from it, and asks first", async () => {
  const h = await updatedHarness("rollback-ask");
  const backup = listBackups(h.paths).find((b) => b.version === "0.2.1")!;
  const result = await runRollback({}, { ...h.deps, confirm: async (q) => (h.events.push(`ask: ${q}`), false) });
  assert.equal(result.rolledBack, false);
  assert.deepEqual(h.events, [`ask: Go back to 0.2.1? Your data returns to the backup of ${formatTakenAt(backup.takenAt)}. Work since then is lost. To keep your data as it is now, run the rollback with --keep-data.`]);
  assert.equal(h.shimVersion(), "0.3.0");
});

test("rollback drains, stops, restores, activates the previous version, starts, and ends the drain", async () => {
  const h = await updatedHarness("rollback");
  const result = await runRollback({ yes: true }, h.deps);
  assert.equal(result.rolledBack, true);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "18\n", "the data is the backup's");
  assert.equal(readManifest(h.paths)?.previous, undefined, "a second rollback does not go forward");
  // Two copies are the backup of 0.3.0's data. Two are the restore of 0.2.1's data.
  assert.deepEqual(h.events, ["drain", "stop (shim 0.3.0)", "copy (shim 0.3.0)", "copy (shim 0.3.0)", "copy (shim 0.3.0)", "copy (shim 0.3.0)", "start (shim 0.2.1)", "end drain"]);
  assert.equal(h.lines.at(-1), "Flywheel 0.2.1 is running. Your agents start work again now.");

  const again: string[] = [];
  const second = await runRollback({ yes: true }, { ...h.deps, say: (l) => again.push(l) });
  assert.equal(second.rolledBack, false);
  assert.match(again.join("\n"), /no version to go back to/);
});

test("rollback starts the browser of the previous version again", async () => {
  const h = await updatedHarness("rollback-browser", { browser: "ok" });
  await runRollback({ yes: true }, h.deps);
  const old = "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full";
  assert.deepEqual(h.events.filter((e) => !e.startsWith("copy")), ["drain", "stop (shim 0.3.0)", "start (shim 0.2.1)", `browser ${old}`, "end drain"]);
  assert.equal(readConfig(h.paths)?.browser?.image, old);
});

test("rollback with no service starts the browser of the previous version again", async () => {
  const h = await updatedHarness("rollback-no-service-browser", { service: "none", browser: "ok" });
  const result = await runRollback({ yes: true }, h.deps);
  assert.equal(result.rolledBack, true);
  assert.deepEqual(h.events.filter((e) => e.startsWith("browser")), ["browser ghcr.io/vectorize-io/flywheel-browser:0.2.1-full"]);
  assert.equal(readConfig(h.paths)?.browser?.image, "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full");
});

test("rollback with no service finishes when the browser cannot start", async () => {
  const h = await updatedHarness("rollback-no-service-no-profile", { service: "none", browser: "ok" });
  const seccompProfile = () => {
    throw new Error("The browser's seccomp profile is missing");
  };
  const result = await runRollback({ yes: true }, { ...h.deps, seccompProfile });
  assert.equal(result.rolledBack, true);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.equal(readConfig(h.paths)?.browser?.image, "ghcr.io/hindsightai/flywheel-browser:0.3.0-full", "config.json names the browser that runs");
  assert.match(h.lines.at(-1)!, /0\.2\.1 is installed/);
});

test("rollback to a backup with no browser keeps the browser that runs, and says so", async () => {
  const h = await updatedHarness("rollback-browser-later");
  // The person started the browser after the update.
  const image = "ghcr.io/hindsightai/flywheel-browser:0.3.0-full";
  writeConfig(h.paths, { ...readConfig(h.paths)!, browser: { image } });
  writeFileSync(h.paths.envFile, `FLYWHEEL_BROWSER_RELAY_URL=http://127.0.0.1:9222\nFLYWHEEL_BROWSER_RELAY_TOKEN=${"b".repeat(64)}\n`);
  const result = await runRollback({ yes: true }, h.deps);
  assert.equal(result.rolledBack, true);
  assert.deepEqual(readConfig(h.paths)?.browser, { image });
  assert.ok(!h.events.some((e) => e.startsWith("browser")));
  assert.ok(h.lines.some((l) => l.includes("names no browser") && l.includes(image)));
});

test("rollback with no backup from the previous version says so and changes nothing", async () => {
  const h = await updatedHarness("rollback-no-backup");
  for (const b of listBackups(h.paths)) rmSync(b.dir, { recursive: true });
  const result = await runRollback({ yes: true }, h.deps);
  assert.equal(result.rolledBack, false);
  assert.match(h.lines.join("\n"), /no backup from 0\.2\.1/);
  assert.deepEqual(h.events, []);
  assert.equal(h.shimVersion(), "0.3.0");
});

test("rollback refuses when previous names a newer version, and names update", async () => {
  const h = upgradeHarness("rollback-forward");
  mkdirSync(join(h.paths.home, "lib", "0.3.0", "dist"), { recursive: true });
  activateManagedCli(h.paths, "0.2.1", { previous: "0.3.0" });
  const result = await runRollback({ yes: true }, h.deps);
  assert.equal(result.rolledBack, false);
  assert.match(h.lines.join("\n"), /flywheel update/);
  assert.deepEqual(h.events, []);
});

test("a backup that fails starts the old version again, waits until it answers, and then ends the drain", async () => {
  const h = upgradeHarness("backup-fails");
  const deps = { ...h.deps, copy: () => { throw new Error("disk went away"); } };
  await assert.rejects(runUpdate({ check: false, yes: true }, deps), /disk went away/);
  assert.deepEqual(h.events.slice(-3), ["stop (shim 0.2.1)", "start (shim 0.2.1)", "end drain"]);
  assert.ok(!h.lines.some((l) => l.startsWith("New work still waits")), "the drain really ended");
  assert.equal(h.shimVersion(), "0.2.1");
});

test("a stop that fails, and a database that does not stop, both leave the old version running and taking work", async () => {
  const stops = upgradeHarness("stop-fails", { stopThrows: true });
  await assert.rejects(runUpdate({ check: false, yes: true }, stops.deps), /Could not stop/);
  assert.equal(stops.events.at(-1), "end drain");
  assert.equal(stops.shimVersion(), "0.2.1");

  const stuck = upgradeHarness("db-stuck");
  writeFileSync(join(stuck.paths.postgres, "postmaster.pid"), "1\n");
  await assert.rejects(runUpdate({ check: false, yes: true }, stuck.deps), /did not stop within/);
  assert.deepEqual(stuck.events.slice(-3), ["stop (shim 0.2.1)", "start (shim 0.2.1)", "end drain"]);
  assert.equal(stuck.shimVersion(), "0.2.1");
});

test("a start that throws after the shim moved is a failed start, and the backup comes back", async () => {
  const h = upgradeHarness("start-throws", { startThrowsOn: "0.3.0" });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.restored, true);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.ok(h.lines.includes("0.3.0 did not start: the service did not start: Job for the unit failed because the control process exited"), h.lines.join("\n"));
  assert.equal(h.events.at(-1), "end drain");
});

test("a server that reports the old version is not healthy", async () => {
  const h = upgradeHarness("old-process", { reportsVersion: "0.2.1" });
  const result = await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(result.restored, true);
  assert.ok(h.lines.some((l) => l.startsWith("0.3.0 did not start: the server reports version 0.2.1")));
});

test("a restore that fails names the backup and the rollback command, and fails the command", async () => {
  const h = upgradeHarness("restore-fails", { healthyStarts: [false] });
  let copies = 0;
  const deps = {
    ...h.deps,
    copy: (from: string, to: string) => {
      copies += 1;
      if (copies > 2) throw new Error("disk went away");
      cpSync(from, to, { recursive: true });
    },
  };
  await assert.rejects(runUpdate({ check: false, yes: true }, deps), /disk went away/);
  const backup = listBackups(h.paths)[0]!;
  const text = h.lines.join("\n");
  assert.ok(text.includes(backup.dir), text);
  assert.match(text, /Run `flywheel rollback` to try the restore again/);
});

test("a failed rollback brings the current version and its data back", async () => {
  const h = await updatedHarness("rollback-fails", { healthyStarts: [true, false, true] });
  const result = await runRollback({ yes: true }, h.deps);
  assert.deepEqual(result, { rolledBack: false, restored: true, exitCode: 1 });
  assert.equal(h.shimVersion(), "0.3.0");
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "19\n", "the data since the update is back");
  assert.equal(readManifest(h.paths)?.previous, "0.2.1", "a later rollback can try again");
});

test("with no service and nothing running, update takes a backup and prunes", async () => {
  const h = upgradeHarness("no-service-backup", { service: "none" });
  for (const v of ["0.1.0", "0.1.1", "0.2.0"]) mkdirSync(join(h.paths.home, "lib", v, "dist"), { recursive: true });
  await runUpdate({ check: false, yes: true }, h.deps);
  assert.equal(listBackups(h.paths).length, 1);
  assert.equal(listBackups(h.paths)[0]!.version, "0.2.1");
  assert.deepEqual(readdirSync(join(h.paths.home, "lib")).sort(), ["0.2.0", "0.2.1", "0.3.0", "manifest.json"]);
});

test("update starts a service that was stopped, and says so", async () => {
  const h = upgradeHarness("was-stopped", { service: "stopped" });
  await runUpdate({ check: false, yes: true }, h.deps);
  assert.ok(h.lines.includes("Flywheel was stopped. The update starts it."));
  assert.ok(!h.events.includes("drain"));
});

test("an interrupt during the wait ends the drain while the service still runs", async () => {
  const h = upgradeHarness("interrupt-wait", { runs: [2, 2, 0] });
  const deps = {
    ...h.deps,
    fetch: async (url: string, init?: Parameters<Fetch>[1]) => {
      if (url.endsWith("/lifecycle")) h.signals.emit("SIGINT");
      return h.deps.fetch(url, init);
    },
  };
  await runUpdate({ check: false, yes: true }, deps).catch(() => undefined);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.exits, [130]);
  assert.ok(h.events.indexOf("end drain") > h.events.indexOf("drain"));
  assert.ok(h.lines.includes("The update stopped. Nothing changed, and new work starts again."), h.lines.join("\n"));
  assert.equal(h.signals.listenerCount("SIGINT"), 0, "the handler is removed after the update");
});

test("an interrupt after the service stopped names the backup and the rollback command", async () => {
  const h = upgradeHarness("interrupt-start");
  const deps = {
    ...h.deps,
    manager: { ...h.deps.manager!, start: async () => {
      if (h.shimVersion() === "0.3.0") h.signals.emit("SIGTERM");
      await h.deps.manager!.start();
    } },
  };
  await runUpdate({ check: false, yes: true }, deps);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.exits, [130]);
  const text = h.lines.join("\n");
  assert.ok(text.includes(listBackups(h.paths)[0]!.dir), text);
  assert.match(text, /flywheel rollback/);
  assert.equal(h.signals.listenerCount("SIGTERM"), 0);
});

test("rollback with an external database refuses unless the person keeps it as it is", async () => {
  const h = await updatedHarness("rollback-external", { database: "external" });
  // The update ran with --skip-backup. A backup of the memory data and config.json from 0.2.1 is still here.
  await takeBackup(h.paths, readConfig(h.paths)!, "0.2.1", { userHome: h.userHome, freeBytes: () => 1e12 });
  await assert.rejects(runRollback({ yes: true }, h.deps), /--keep-database\..*--keep-data/);
  assert.deepEqual(h.events, []);
  const result = await runRollback({ yes: true, keepDatabase: true }, h.deps);
  assert.equal(result.rolledBack, true);
  assert.ok(h.lines.includes("Your external database is not restored. It keeps the schema of 0.3.0."));
});

test("rollback keeps the channel of the current config.json", async () => {
  const h = await updatedHarness("rollback-channel");
  writeConfig(h.paths, { ...readConfig(h.paths)!, release: { channel: "next" } });
  await runRollback({ yes: true }, h.deps);
  assert.deepEqual(readConfig(h.paths)?.release, { channel: "next" });
});

test("rollback with no service takes a backup of the current data first", async () => {
  const h = await updatedHarness("rollback-no-service", { service: "none" });
  await runRollback({ yes: true }, h.deps);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.ok(listBackups(h.paths).some((b) => b.version === "0.3.0"), "the data of 0.3.0 is kept");
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "18\n");
});

test("rollback --keep-data asks a question that names the backup it leaves alone", async () => {
  const h = await updatedHarness("keep-data-ask");
  const backup = listBackups(h.paths).find((b) => b.version === "0.2.1")!;
  const result = await runRollback({ keepData: true }, { ...h.deps, confirm: async (q) => (h.events.push(`ask: ${q}`), false) });
  assert.equal(result.rolledBack, false);
  assert.deepEqual(h.events, [`ask: Go back to 0.2.1 and keep your data as it is now? To return to the backup of ${formatTakenAt(backup.takenAt)} instead, run the rollback without --keep-data.`]);
});

test("rollback --keep-data activates the previous version with no restore, and keeps the data written since the update", async () => {
  const h = await updatedHarness("keep-data");
  const backups = listBackups(h.paths).length;
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, true);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "19\n", "the data written since the update stays");
  assert.equal(readManifest(h.paths)?.previous, undefined, "a second rollback does not go forward");
  assert.deepEqual(h.events, ["drain", "stop (shim 0.3.0)", "start (shim 0.2.1)", "end drain"], "nothing is copied");
  assert.equal(listBackups(h.paths).length, backups, "no backup is taken or removed");
  assert.equal(h.lines.at(-1), "Flywheel 0.2.1 is running. Your agents start work again now.");
});

test("rollback --keep-data refuses when the current release contracts the schema, and says why", async () => {
  const h = await updatedHarness("keep-data-contract", { contractSince: "0.3.0" });
  const backup = listBackups(h.paths).find((b) => b.version === "0.2.1")!;
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, false);
  assert.equal(result.exitCode, 1);
  assert.deepEqual(h.events, []);
  assert.equal(h.shimVersion(), "0.3.0");
  assert.deepEqual(h.lines, [
    "0.3.0 changed the schema in a way 0.2.1 cannot read, so rollback cannot keep your data.",
    `To go back, run the rollback without --keep-data. Your data then returns to the backup of ${formatTakenAt(backup.takenAt)}.`,
  ]);
});

test("rollback --keep-data refuses to skip back past a release that changed the schema, and names it", async () => {
  // 0.1.0 updated straight to 0.3.0. 0.2.0, which it skipped, changed the schema.
  const h = await updatedHarness("keep-data-skip", { contractSince: "0.2.0" });
  mkdirSync(join(h.paths.home, "lib", "0.1.0", "dist"), { recursive: true });
  writeFileSync(join(h.paths.home, "lib", "0.1.0", "dist", "index.js"), "");
  activateManagedCli(h.paths, "0.1.0");
  activateManagedCli(h.paths, "0.3.0");
  assert.equal(readManifest(h.paths)?.previous, "0.1.0");
  h.events.length = 0;
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, false);
  assert.equal(result.exitCode, 1);
  assert.deepEqual(h.events, []);
  assert.equal(h.shimVersion(), "0.3.0");
  assert.equal(h.lines[0], "0.2.0 changed the schema in a way 0.1.0 cannot read, so rollback cannot keep your data.");
});

test("rollback --keep-data goes back to a version that already had the last schema change", async () => {
  const h = await updatedHarness("keep-data-after-contract", { contractSince: "0.2.0" });
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, true);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "19\n");
});

test("when the current release contracts the schema, the rollback question does not offer --keep-data", async () => {
  const h = await updatedHarness("keep-data-contract-ask", { contractSince: "0.3.0" });
  await runRollback({}, { ...h.deps, confirm: async (q) => (h.events.push(`ask: ${q}`), false) });
  assert.equal(h.events.length, 1);
  assert.ok(!h.events[0]!.includes("--keep-data"), h.events[0]);
});

test("rollback --keep-data refuses when it cannot read the current release's package.json", async () => {
  const h = await updatedHarness("keep-data-unknown");
  rmSync(join(h.paths.home, "lib", "0.3.0", "package.json"));
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, false);
  assert.equal(result.exitCode, 1);
  assert.deepEqual(h.events, []);
  assert.match(h.lines[0]!, /cannot tell whether 0\.2\.1 can use the database of 0\.3\.0, because .* cannot be read/);
});

test("rollback --keep-data needs no backup from the previous version", async () => {
  const h = await updatedHarness("keep-data-no-backup");
  for (const b of listBackups(h.paths)) rmSync(b.dir, { recursive: true });
  const result = await runRollback({ keepData: true }, { ...h.deps, confirm: async (q) => (h.events.push(`ask: ${q}`), true) });
  assert.equal(result.rolledBack, true);
  assert.equal(h.events[0], "ask: Go back to 0.2.1 and keep your data as it is now? There is no backup from 0.2.1 to return to.");
  assert.equal(h.shimVersion(), "0.2.1");
});

test("with no backup, rollback names --keep-data when the schema allows it", async () => {
  const h = await updatedHarness("no-backup-keep-data");
  for (const b of listBackups(h.paths)) rmSync(b.dir, { recursive: true });
  await runRollback({ yes: true }, h.deps);
  assert.match(h.lines.join("\n"), /no backup from 0\.2\.1/);
  assert.match(h.lines.join("\n"), /--keep-data/);
});

test("rollback --keep-data with an external database needs no --keep-database, and restores nothing", async () => {
  for (const keepDatabase of [false, true]) {
    const h = await updatedHarness(`keep-data-external-${keepDatabase}`, { database: "external" });
    await takeBackup(h.paths, readConfig(h.paths)!, "0.2.1", { userHome: h.userHome, freeBytes: () => 1e12 });
    const memory = join(h.userHome, ".pg0", "instances", h.config.hindsight.pg0Instance, "data", "PG_VERSION");
    writeFileSync(memory, "19\n");
    h.events.length = 0;
    const result = await runRollback({ yes: true, keepData: true, keepDatabase }, h.deps);
    assert.equal(result.rolledBack, true);
    assert.deepEqual(h.events, ["drain", "stop (shim 0.3.0)", "start (shim 0.2.1)", "end drain"]);
    assert.equal(readFileSync(memory, "utf8"), "19\n", "the memory data stays");
    assert.ok(!h.lines.some((l) => l.includes("not restored")), h.lines.join("\n"));
  }
});

test("rollback --keep-data moves the browser to the previous release, and keeps the memory service that wrote the data", async () => {
  const h = await updatedHarness("keep-data-browser", { browser: "ok", memory: NEXT_MEMORY });
  writeFileSync(join(h.paths.home, "lib", "0.2.1", "package.json"), JSON.stringify({ version: "0.2.1", flywheel: { memoryPackage: "hindsight-api==1.2.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.2.0" } }));
  await runRollback({ yes: true, keepData: true }, h.deps);
  const old = "ghcr.io/vectorize-io/flywheel-browser:0.2.1-full";
  assert.deepEqual(h.events, ["drain", "stop (shim 0.3.0)", "start (shim 0.2.1)", `browser ${old}`, "end drain"]);
  const config = readConfig(h.paths)!;
  assert.equal(config.browser?.image, old);
  assert.equal(managedMemory(config).package, NEXT_MEMORY.memoryPackage);
  assert.ok(h.lines.includes("The memory service stays on 1.3.0, because it keeps the data it wrote since the update. The next update moves it with the release."), h.lines.join("\n"));
  assert.deepEqual(managedMemory(config).keptFromRelease, { package: NEXT_MEMORY.memoryPackage, image: NEXT_MEMORY.memoryImage });
});

test("rollback --keep-data with no service activates the previous version and takes no backup", async () => {
  const h = await updatedHarness("keep-data-no-service", { service: "none", browser: "ok" });
  const backups = listBackups(h.paths).length;
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, true);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.equal(listBackups(h.paths).length, backups);
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "19\n");
  assert.deepEqual(h.events.filter((e) => e.startsWith("browser")), ["browser ghcr.io/vectorize-io/flywheel-browser:0.2.1-full"]);
  // CI forces color, so the comparison leaves out the color codes.
  assert.equal(stripVTControlCharacters(h.lines.at(-1) ?? ""), "Flywheel 0.2.1 is installed, and your data stays as it is now. To run it: flywheel start.");
});

test("when the previous version fails after rollback --keep-data, the current version starts again on the same data", async () => {
  const h = await updatedHarness("keep-data-fails", { healthyStarts: [true, false, true], browser: "ok" });
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, false);
  assert.equal(result.exitCode, 1);
  assert.equal(h.shimVersion(), "0.3.0");
  assert.deepEqual(h.events, ["drain", "stop (shim 0.3.0)", "start (shim 0.2.1)", "stop (shim 0.2.1)", "start (shim 0.3.0)", "end drain"]);
  assert.equal(readConfig(h.paths)?.browser?.image, "ghcr.io/hindsightai/flywheel-browser:0.3.0-full", "config.json names the browser that runs");
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "19\n");
  assert.ok(!h.events.some((e) => e.startsWith("copy")));
  assert.equal(readManifest(h.paths)?.previous, "0.2.1", "a later rollback can try again");
});

test("rollback --keep-data needs the server to report the previous version", async () => {
  // The server of 0.3.0 still answers, so the start of 0.2.1 did not take.
  const h = await updatedHarness("keep-data-old-process", { reportsVersion: "0.3.0" });
  const result = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(result.rolledBack, false);
  assert.ok(h.lines.some((l) => l.startsWith("0.2.1 did not start: the server reports version 0.3.0")), h.lines.join("\n"));
  assert.equal(h.shimVersion(), "0.3.0");
});

test("a contractSince that is not a version makes --keep-data refuse, and the rollback with the backup still runs", async () => {
  const h = await updatedHarness("keep-data-bad-since");
  const file = join(h.paths.home, "lib", "0.3.0", "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  pkg.flywheel.contractSince = "soon";
  writeFileSync(file, JSON.stringify(pkg));
  const refused = await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(refused.rolledBack, false);
  assert.equal(refused.exitCode, 1);
  assert.match(h.lines[0]!, /cannot tell whether 0\.2\.1 can use the database of 0\.3\.0, because flywheel.contractSince in .*package\.json is not a version/);
  const restored = await runRollback({ yes: true }, h.deps);
  assert.equal(restored.rolledBack, true);
  assert.equal(readFileSync(join(h.paths.postgres, "PG_VERSION"), "utf8"), "18\n");
});

test("after rollback --keep-data, the next update moves the memory service that the rollback kept", async () => {
  const h = await updatedHarness("keep-data-memory-later", { memory: NEXT_MEMORY });
  await runRollback({ yes: true, keepData: true }, h.deps);
  const kept = readConfig(h.paths)!;
  assert.equal(managedMemory(kept).package, NEXT_MEMORY.memoryPackage);
  // A later release on hindsight-api 1.4.0. 0.2.1 runs the update, and its own release is on 1.2.0.
  const later = { memoryPackage: "hindsight-api==1.4.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.4.0" };
  const moved = moveMemoryService(kept, { memoryPackage: "hindsight-api==1.2.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.2.0" }, later);
  assert.equal(managedMemory(moved.config).package, later.memoryPackage);
  assert.equal(managedMemory(moved.config).image, later.memoryImage);
  assert.deepEqual(moved.lines, ["The memory service moves from 1.3.0 to 1.4.0."]);
  assert.equal(managedMemory(moved.config).keptFromRelease, undefined, "the mark goes once the release moves it");
});

test("a memory service set by hand is not kept as a release value by rollback --keep-data", async () => {
  const h = await updatedHarness("keep-data-memory-hand", { memory: NEXT_MEMORY });
  writeConfig(h.paths, { ...readConfig(h.paths)!, hindsight: { ...managedMemory(readConfig(h.paths)), package: "hindsight-api==9.9.9" } });
  await runRollback({ yes: true, keepData: true }, h.deps);
  assert.equal(managedMemory(readConfig(h.paths)).keptFromRelease?.package, undefined);
});

test("an interrupt after a rollback moved the version names service start and update, and not rollback", async () => {
  const h = await updatedHarness("interrupt-rollback");
  const deps = {
    ...h.deps,
    manager: { ...h.deps.manager!, start: async () => {
      if (h.shimVersion() === "0.2.1") h.signals.emit("SIGTERM");
      await h.deps.manager!.start();
    } },
  };
  await runRollback({ yes: true, keepData: true }, deps);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.exits, [130]);
  const text = h.lines.join("\n");
  assert.doesNotMatch(text, /flywheel rollback/);
  assert.match(text, /0\.2\.1 is in place\. To start it, run `flywheel service start`\. To return to 0\.3\.0, run `flywheel update`\./);
});

test("update fails the command when npm cannot be reached, and when there is no terminal and no --yes", async () => {
  const unreachable = await runUpdate({ check: false }, { paths: instancePaths(home, "update"), exec: fakeExec({}), say: () => {} });
  assert.equal(unreachable.exitCode, 1);
  const h = upgradeHarness("no-tty");
  const lines: string[] = [];
  const { confirm: _confirm, ...noTerminal } = h.deps;
  const result = await runUpdate({ check: false }, { ...noTerminal, say: (l) => lines.push(l) });
  assert.equal(result.exitCode, 1);
  assert.ok(!h.events.includes("download"));
  assert.match(lines.join("\n"), /--yes/);
});

test("--wait-minutes takes only a positive whole number", () => {
  assert.equal(positiveMinutes("5"), 5);
  for (const bad of ["0", "-1", "1.5", "soon", ""]) assert.throws(() => positiveMinutes(bad), /positive whole number/);
});

test("a failed schema rehearsal restarts the old service without changing the shim or backup", async () => {
  const h = upgradeHarness("failed-rehearsal", { contractSince: "0.3.0" });
  await assert.rejects(runUpdate({ check: false, yes: true }, {
    ...h.deps,
    rehearse: async (backup: string, migrations: string) => {
      assert.equal(h.shimVersion(), "0.2.1");
      assert.equal(readFileSync(join(backup, "control", "PG_VERSION"), "utf8"), "18\n");
      assert.equal(migrations, join(h.paths.home, "lib", "0.3.0", "dist", "migrations"));
      throw new Error("Resolve active delegation destinations before cutover: fixture");
    },
  }), /Resolve active delegation destinations before cutover: fixture/);
  assert.equal(h.shimVersion(), "0.2.1");
  assert.ok(h.events.includes("start (shim 0.2.1)"));
  assert.equal(listBackups(h.paths).length, 1);
});

test("an embedded contract upgrade cannot silently bypass rehearsal", async () => {
  const h = upgradeHarness("contract-skip", { contractSince: "0.3.0" });
  await assert.rejects(runUpdate({ check: false, yes: true, skipBackup: true }, h.deps), /requires a backup/);
  assert.equal(h.shimVersion(), "0.2.1");
});
