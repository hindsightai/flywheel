import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome } from "../../test/helpers";
import { defaultConfig, writeConfig } from "../config";
import { instancePaths } from "../home";
import { runUninstall } from "./uninstall";
import { latestVersion, runUpdate } from "./update";

const { home, cleanup } = tempHome();
after(cleanup);

test("update says what is available and installs nothing when asked only to check", async () => {
  const paths = instancePaths(home, "update");
  const lines: string[] = [];
  const exec = fakeExec({ "npm view hindsight-os version": { stdout: "9.9.9\n" } });
  const result = await runUpdate({ instance: "update", check: true }, { paths, exec, say: (l) => lines.push(l) });
  assert.deepEqual(result, { installed: null, latest: "9.9.9", current: "0.1.0" });
  assert.ok(lines.some((l) => l.includes("9.9.9") && l.includes("hindsight-os update")));
  assert.ok(!exec.calls.some((c) => c.startsWith("npm pack")), "nothing was downloaded");
});

test("update says so in one sentence when npm cannot be reached", async () => {
  const lines: string[] = [];
  const result = await runUpdate({ instance: "update", check: true }, { paths: instancePaths(home, "update"), exec: fakeExec({}), say: (l) => lines.push(l) });
  assert.equal(result.latest, null);
  assert.deepEqual(lines, ["Could not reach npm to check for a new version. Try again when you are online."]);
});

/** The promise of `uninstall`: nothing starts at login any more, and a company is never deleted by surprise. */
test("uninstall removes the service and the program, and keeps the instance unless purged", async () => {
  const paths = instancePaths(home, "gone");
  writeConfig(paths, defaultConfig("gone"));
  mkdirSync(paths.bin, { recursive: true });
  writeFileSync(paths.managedCli, "#!/bin/sh\n");
  mkdirSync(join(paths.home, "lib", "0.1.0"), { recursive: true });
  // Both managers are scripted so the assertion below holds wherever the suite runs.
  const exec = fakeExec({ "launchctl bootout gui/501/io.hindsight.os.gone": {}, "launchctl disable gui/501/io.hindsight.os.gone": {}, "systemctl --user show-environment": {}, "systemctl --user disable --now hindsight-os-gone.service": {}, "systemctl --user daemon-reload": {} });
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

test("latestVersion reads npm's answer and gives up quietly on anything else", async () => {
  assert.equal(await latestVersion(fakeExec({ "npm view hindsight-os version": { stdout: "1.2.3\n" } })), "1.2.3");
  assert.equal(await latestVersion(fakeExec({ "npm view hindsight-os version": { stdout: "not a version" } })), null);
  assert.equal(await latestVersion(fakeExec({})), null);
});
