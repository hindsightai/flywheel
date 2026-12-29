import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome, type Exec } from "./helpers";
import { instancePaths } from "../src/home";
import { CommandService, LaunchdManager, SystemdManager, detectServiceManager, launchdLabel, renderLaunchdPlist, renderSystemdUnit, servicePath, systemdUnitName } from "../src/service-manager";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");

test("names: io.hindsightai.flywheel.<instance> and flywheel-<instance>.service", () => {
  assert.equal(launchdLabel("default"), "io.hindsightai.flywheel.default");
  assert.equal(systemdUnitName("work"), "flywheel-work.service");
});

test("the launchd plist runs the managed CLI at login with KeepAlive, the user's PATH, and the instance's logs", () => {
  const plist = renderLaunchdPlist({ instanceId: "default", cli: "/u/.flywheel/bin/flywheel", home: "/u/.flywheel", path: "/opt/homebrew/bin:/usr/bin", logDir: "/u/.flywheel/default/logs" });
  assert.match(plist, /<key>Label<\/key><string>io\.hindsightai\.flywheel\.default<\/string>/);
  assert.match(plist, /<string>\/u\/\.flywheel\/bin\/flywheel<\/string><string>start<\/string><string>--instance<\/string><string>default<\/string><string>--foreground<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key><true\/>/);
  assert.match(plist, /<key>PATH<\/key><string>\/opt\/homebrew\/bin:\/usr\/bin<\/string>/);
  assert.match(plist, /<key>FLYWHEEL_HOME<\/key><string>\/u\/\.flywheel<\/string>/);
  assert.match(plist, /<key>StandardErrorPath<\/key><string>\/u\/\.flywheel\/default\/logs\/service\.log<\/string>/);
  assert.ok(!plist.includes("&"), "values are XML-escaped");
});

test("the systemd unit is a user unit with Restart=always and the same command", () => {
  const unit = renderSystemdUnit({ instanceId: "default", cli: "/u/.flywheel/bin/flywheel", home: "/u/.flywheel", path: "/usr/local/bin:/usr/bin", logDir: "/u/logs" });
  assert.match(unit, /ExecStart="\/u\/\.flywheel\/bin\/flywheel" start --instance "default" --foreground/);
  assert.match(unit, /Restart=always/);
  assert.match(unit, /Environment="FLYWHEEL_HOME=\/u\/\.flywheel"/);
  assert.match(unit, /WantedBy=default\.target/);
});

test("install writes the definition under the user's home and bootstraps it; status reads it back", async () => {
  const exec = fakeExec({
    [`launchctl bootstrap gui/501 ${join(home, "Library/LaunchAgents/io.hindsightai.flywheel.default.plist")}`]: {},
    "launchctl enable gui/501/io.hindsightai.flywheel.default": {},
    "launchctl print gui/501/io.hindsightai.flywheel.default": { stdout: "state = running\npid = 4242\n" },
  });
  const m = new LaunchdManager({ instanceId: "default", userHome: home, uid: 501, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs, exec });
  const result = await m.install({ startNow: true, startOnLogin: true });
  assert.equal(result.changed, true);
  assert.ok(existsSync(m.definitionPath));
  assert.match(readFileSync(m.definitionPath, "utf8"), /io\.hindsightai\.flywheel\.default/);
  const status = await m.status();
  assert.deepEqual(status, { platform: "launchd", name: "io.hindsightai.flywheel.default", installed: true, active: true, pid: 4242, definitionPath: m.definitionPath });
  assert.equal((await m.install({ startNow: false, startOnLogin: true })).changed, false);
});

test("uninstall boots the job out and removes the definition, so nothing is left to start at login", async () => {
  const exec = fakeExec({ "launchctl bootout gui/501/io.hindsightai.flywheel.gone": {}, "launchctl disable gui/501/io.hindsightai.flywheel.gone": {} });
  const m = new LaunchdManager({ instanceId: "gone", userHome: home, uid: 501, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs, exec });
  await m.install({ startNow: false, startOnLogin: false });
  assert.ok(existsSync(m.definitionPath));
  await m.uninstall();
  assert.ok(!existsSync(m.definitionPath));
  assert.ok(exec.calls.includes("launchctl bootout gui/501/io.hindsightai.flywheel.gone"));
  assert.ok(exec.calls.includes("launchctl disable gui/501/io.hindsightai.flywheel.gone"), "the installed service is told not to come back at login");
});

test("uninstall leaves no launchd override behind for a service it never installed", async () => {
  const exec = fakeExec({ "launchctl bootout gui/501/io.hindsightai.flywheel.absent": {} });
  const m = new LaunchdManager({ instanceId: "absent", userHome: home, uid: 501, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs, exec });
  assert.ok(!existsSync(m.definitionPath));
  await m.uninstall();
  // `launchctl disable` writes a permanent override into launchd's database, even for a label with no job.
  assert.ok(!exec.calls.some((c) => c.includes("disable")), `nothing was disabled: ${exec.calls.join(", ")}`);
});

test("servicePath dedupes PATH, resolves symlinked entries, and drops directories that no longer exist", () => {
  const real = join(home, "node-versions", "v22", "bin");
  mkdirSync(real, { recursive: true });
  const transient = join(home, "fnm_multishells", "48213_1760000000000");
  mkdirSync(transient, { recursive: true });
  symlinkSync(real, join(transient, "bin"));
  const resolved = realpathSync(real);
  const path = servicePath({ PATH: `${join(transient, "bin")}:${real}:${real}:/usr/bin:${join(home, "gone")}:${join(home, "checkout", "node_modules", ".bin")}` });
  const parts = path.split(":");
  assert.equal(parts.filter((p) => p === resolved).length, 1, "the symlink and the two literal copies collapse to one real path");
  assert.ok(!path.includes("fnm_multishells"), "fnm's per-shell directory is replaced by the version it points at");
  assert.ok(!path.includes(join(home, "gone")));
  assert.ok(!path.includes("node_modules"), "a checkout's binaries are not what a login service should resolve");
  assert.equal(parts.filter((p) => p === "/usr/bin").length, 1, "the standard directories are appended once");
  // On Ubuntu /bin is a symlink to /usr/bin, so it collapses into that entry.
  assert.ok(parts.includes(realpathSync("/bin")));
});

test("detectServiceManager picks launchd on darwin, systemd on linux with a user manager, and nothing elsewhere", async () => {
  const base = { instanceId: "default", userHome: home, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs };
  assert.equal((await detectServiceManager({ ...base, platform: "darwin", exec: fakeExec({}) }))?.platform, "launchd");
  assert.equal((await detectServiceManager({ ...base, platform: "linux", exec: fakeExec({ "systemctl --user show-environment": {} }) }))?.platform, "systemd");
  assert.equal(await detectServiceManager({ ...base, platform: "linux", exec: fakeExec({}) }), null);
  assert.equal(await detectServiceManager({ ...base, platform: "win32", exec: fakeExec({}) }), null);
  assert.ok(SystemdManager);
});

test("stop waits up to 90 seconds, and throws with the command's last line on a non-zero exit", async () => {
  for (const make of [
    (exec: Exec) => new LaunchdManager({ instanceId: "stopping", userHome: home, uid: 501, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs, exec }),
    (exec: Exec) => new SystemdManager({ instanceId: "stopping", userHome: home, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs, exec }),
  ]) {
    const timeouts: (number | undefined)[] = [];
    const ok: Exec = async (_file, _args, options) => {
      timeouts.push(options?.timeoutMs);
      return { code: 0, stdout: "", stderr: "" };
    };
    await make(ok).stop();
    assert.deepEqual(timeouts, [90_000]);

    const failing: Exec = async () => ({ code: 1, stdout: "", stderr: "first line\nJob for the unit failed to stop\n" });
    await assert.rejects(make(failing).stop(), /Job for the unit failed to stop/);
  }
});

test("launchd stop takes exit 3, 5 and 113 as a job that is not loaded", async () => {
  for (const code of [3, 5, 113]) {
    const exec: Exec = async () => ({ code, stdout: "", stderr: "Boot-out failed" });
    await new LaunchdManager({ instanceId: "absent", userHome: home, uid: 501, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs, exec }).stop();
  }
});

/** A command service with a fake shell, a fake pid file and a clock that moves only when it sleeps. */
function commandHarness(o: { code?: number; exitsAfterSignal?: boolean; busyPorts?: Map<number, number> } = {}) {
  let pid: number | null = 4242;
  let t = 0;
  const signals: string[] = [];
  /** A port and the time at which its last process lets it go. */
  const busy = o.busyPorts ?? new Map<number, number>();
  const exec = fakeExec({ "sh -c nohup run-me &": { code: o.code ?? 0, stderr: o.code ? "first\nrun-me: not found\n" : "" } });
  const service = new CommandService({
    command: "nohup run-me &",
    pidOf: () => pid,
    exec,
    kill: (p, signal) => {
      signals.push(`${signal} ${p}`);
      if (o.exitsAfterSignal !== false) pid = null;
    },
    clock: { now: () => t, sleep: async (ms) => void (t += ms) },
    ports: () => [4890, 3290],
    isPortFree: async (port) => (busy.get(port) ?? 0) <= t,
  });
  return { service, exec, signals, setPid: (p: number | null) => void (pid = p), elapsed: () => t, advance: (ms: number) => void (t += ms) };
}

test("the command service starts with the restart command in a shell, and throws with its last line on a failure", async () => {
  const h = commandHarness();
  await h.service.start();
  assert.deepEqual(h.exec.calls, ["sh -c nohup run-me &"]);
  await assert.rejects(commandHarness({ code: 127 }).service.start(), /The restart command exited 127: run-me: not found/);
});

test("the command service stops the supervisor in the pid file with SIGTERM, and waits for it to exit", async () => {
  const h = commandHarness();
  assert.deepEqual(await h.service.status(), { platform: "command", name: "the restart command", installed: true, active: true, pid: 4242, definitionPath: "" });
  await h.service.stop();
  assert.deepEqual(h.signals, ["SIGTERM 4242"]);
  assert.equal((await h.service.status()).active, false);
  await h.service.stop();
  assert.deepEqual(h.signals, ["SIGTERM 4242"], "with no pid there is nothing to stop");

  const stuck = commandHarness({ exitsAfterSignal: false });
  await assert.rejects(stuck.service.stop(), /pid 4242 did not stop within 90 seconds/);
  assert.ok(stuck.elapsed() >= 90_000);
});

test("the command service waits until the instance's ports are free after the supervisor exits, and names a port that stays taken", async () => {
  // The server child lets 4890 go two seconds after its supervisor exits. The next start must not find it taken.
  const h = commandHarness({ busyPorts: new Map([[4890, 2000]]) });
  await h.service.stop();
  assert.ok(h.elapsed() >= 2000, "the stop returns only once 4890 is free");

  const orphan = commandHarness({ busyPorts: new Map([[4890, Number.POSITIVE_INFINITY]]) });
  await assert.rejects(orphan.service.stop(), /port 4890 is still taken 90 seconds after the stop/);
  assert.ok(orphan.elapsed() >= 90_000);
});

test("the command service says the process is gone once it ran and stopped, or never started within a minute", async () => {
  const h = commandHarness();
  h.setPid(null);
  await h.service.start();
  assert.equal(await h.service.exited(), null, "the process may still be starting");
  h.setPid(7);
  assert.equal(await h.service.exited(), null);
  h.setPid(null);
  assert.match((await h.service.exited()) ?? "", /stopped after the start/);

  const never = commandHarness();
  never.setPid(null);
  await never.service.start();
  never.advance(61_000);
  assert.match((await never.service.exited()) ?? "", /did not start within 60 seconds/);
});

test("onboarding and the service find npm binaries even when the prefix was absent at login", async () => {
  const { harnessPath } = await import("../src/service-manager");
  const prefix = join(home, "custom npm");
  const env = { HOME: home, PATH: "/usr/bin" };
  const path = await harnessPath(fakeExec({ "npm prefix -g": { stdout: prefix + "\n" } }), env);
  assert.equal(path.split(":")[0], "/usr/bin");
  assert.ok(path.split(":").includes(join(prefix, "bin")));
  mkdirSync(join(prefix, "bin"), { recursive: true });
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  const installed = servicePath({ ...env, PATH: path }).split(":");
  for (const dir of [join(prefix, "bin"), join(home, ".local/bin")]) assert.ok(installed.includes(realpathSync(dir)));
});
