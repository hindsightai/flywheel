import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fakeExec, tempHome } from "../../test/helpers";
import { childEnv, defaultConfig, writeConfig } from "../config";
import { instancePaths } from "../home";
import { WEB_HOSTNAME, httpAnswers, webChildEnv, workspaceRoot } from "./start";
import { runUninstall } from "./uninstall";
import { runUpdate } from "./update";

const { home, cleanup } = tempHome();
after(cleanup);

test("update says what is available and installs nothing when asked only to check", async () => {
  const paths = instancePaths(home, "update");
  const lines: string[] = [];
  const exec = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "9.9.9\n" } });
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

test("update names the ~/.npmrc line and the token when npm cannot find the scoped package", async () => {
  const lines: string[] = [];
  const exec = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { code: 1, stderr: "npm error code E404\nnpm error 404 Not Found\n" } });
  const result = await runUpdate({ instance: "update", check: true }, { paths: instancePaths(home, "update"), exec, say: (l) => lines.push(l) });
  assert.equal(result.latest, null);
  const text = lines.join("\n");
  assert.match(text, /@vectorize-io\/hindsight-os/);
  assert.match(text, /~\/\.npmrc/);
  assert.match(text, /@vectorize-io:registry=https:\/\/npm\.pkg\.github\.com/);
  assert.match(text, /read:packages/);
  assert.match(text, /deploy\/gce\/README\.md/);
  assert.doesNotMatch(text, /online/);
});

test("update --channel next reads the next dist-tag and records the channel in config.json", async () => {
  const paths = instancePaths(home, "channel");
  writeConfig(paths, defaultConfig("channel"));
  const exec = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.next": { stdout: "0.2.0-next.1\n" } });
  const result = await runUpdate({ instance: "channel", check: true, channel: "next" }, { paths, exec, say: () => {} });
  assert.equal(result.latest, "0.2.0-next.1");
  assert.deepEqual(exec.calls, ["npm view @vectorize-io/hindsight-os dist-tags.next"]);
  assert.equal(JSON.parse(readFileSync(paths.config, "utf8")).release.channel, "next");

  const later = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.next": { stdout: "0.2.0-next.2\n" } });
  await runUpdate({ instance: "channel", check: true }, { paths, exec: later, say: () => {} });
  assert.deepEqual(later.calls, ["npm view @vectorize-io/hindsight-os dist-tags.next"], "a later update with no flag uses the recorded channel");
});

test("update never goes backwards, and names rollback for an older version", async () => {
  const paths = instancePaths(home, "older");
  writeConfig(paths, defaultConfig("older"));
  const same: string[] = [];
  const equal = await runUpdate({ instance: "older", check: false }, { paths, exec: fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "0.1.0\n" } }), say: (l) => same.push(l) });
  assert.equal(equal.installed, null);
  assert.deepEqual(same, ["Hindsight OS 0.1.0 is the newest version on the latest channel."]);

  const lower: string[] = [];
  const exec = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "0.0.9\n" } });
  const older = await runUpdate({ instance: "older", check: false }, { paths, exec, say: (l) => lower.push(l) });
  assert.equal(older.installed, null);
  assert.match(lower.join("\n"), /0\.1\.0 is the newest/);
  assert.match(lower.join("\n"), /hindsight-os rollback/);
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
