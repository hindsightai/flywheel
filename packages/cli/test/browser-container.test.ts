import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { tempHome, type Exec } from "./helpers";
import { browserImage, startBrowser } from "../src/browser-container";
import { defaultConfig, readConfig, readEnvFile, writeConfig } from "../src/config";
import { instancePaths } from "../src/home";
import { VERSION } from "../src/version";

const { home, cleanup } = tempHome();
after(cleanup);

/** Records each docker call with the environment it got. `pull` fails when asked. */
function dockerExec(o: { pull?: "fails"; daemon?: "stopped"; compose?: "running" } = {}) {
  const calls: { key: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
  const exec: Exec = async (file, args, options) => {
    const key = [file, ...args].join(" ");
    calls.push({ key, args, env: options?.env });
    if (key === "docker --version") return { code: 0, stdout: "Docker version 28.5.1\n", stderr: "" };
    if (args[0] === "info" && o.daemon === "stopped") return { code: 1, stdout: "", stderr: "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n" };
    if (key === "docker ps -q -f name=^flywheel-browser$" && o.compose === "running") return { code: 0, stdout: "3f2a\n", stderr: "" };
    if (args[0] === "pull" && o.pull === "fails") return { code: 1, stdout: "", stderr: "Error response from daemon: denied\n" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { exec, calls };
}

test("browser start runs the release's full image on 127.0.0.1:9222, with what docker/compose.yaml sets", async () => {
  const paths = instancePaths(home, "browser");
  writeConfig(paths, defaultConfig("browser"));
  const { exec, calls } = dockerExec();
  const lines: string[] = [];
  await startBrowser(paths, { exec, say: (l) => lines.push(l) });

  const image = `ghcr.io/vectorize-io/flywheel-browser:${VERSION}-full`;
  assert.equal(browserImage(VERSION), image);
  assert.ok(calls.some((c) => c.key === `docker pull ${image}`));
  const run = calls.find((c) => c.args[0] === "run")!;
  const args = run.args;
  assert.equal(args.at(-1), image);
  const after = (flag: string) => args.filter((_, i) => args[i - 1] === flag);
  assert.ok(args.includes("-d"));
  assert.deepEqual(after("-p"), ["127.0.0.1:9222:9222"]);
  assert.deepEqual(after("-v"), ["flywheel-browser-browser-data:/data"]);
  assert.deepEqual(after("-e").sort(), ["FLYWHEEL_BROWSER_MODE=full", "FLYWHEEL_RELAY_TOKEN"]);
  const seccomp = after("--security-opt")[0]!;
  assert.match(seccomp, /^seccomp=.*seccomp\.json$/);
  assert.ok(existsSync(seccomp.slice("seccomp=".length)), "the profile is a file docker can read");
  assert.equal(JSON.parse(readFileSync(seccomp.slice("seccomp=".length), "utf8")).defaultAction, "SCMP_ACT_ERRNO");

  const env = readEnvFile(paths.envFile);
  assert.equal(env.FLYWHEEL_BROWSER_RELAY_URL, "http://127.0.0.1:9222");
  assert.match(env.FLYWHEEL_BROWSER_RELAY_TOKEN!, /^[0-9a-f]{64}$/);
  assert.equal(run.env?.FLYWHEEL_RELAY_TOKEN, env.FLYWHEEL_BROWSER_RELAY_TOKEN, "the container gets the same token");
  assert.ok(!args.some((a) => a.includes(env.FLYWHEEL_BROWSER_RELAY_TOKEN!)), "the token is not on the command line");
  assert.deepEqual(readConfig(paths)?.browser, { image });
  assert.match(lines.join("\n"), /flywheel service restart/);

  // A second start keeps the token, so the server's .env stays right.
  const again = dockerExec();
  await startBrowser(paths, { exec: again.exec, say: () => {} });
  assert.equal(readEnvFile(paths.envFile).FLYWHEEL_BROWSER_RELAY_TOKEN, env.FLYWHEEL_BROWSER_RELAY_TOKEN);
  assert.ok(again.calls.findIndex((c) => c.args[0] === "rm") < again.calls.findIndex((c) => c.args[0] === "run"), "the old container goes first");
});

test("a failed pull starts nothing, changes nothing, and names docker login ghcr.io", async () => {
  const paths = instancePaths(home, "browser-denied");
  writeConfig(paths, defaultConfig("browser-denied"));
  const { exec, calls } = dockerExec({ pull: "fails" });
  await assert.rejects(startBrowser(paths, { exec, say: () => {} }), /docker login ghcr\.io/);
  assert.ok(!calls.some((c) => c.args[0] === "run" || c.args[0] === "rm"));
  assert.equal(readConfig(paths)?.browser, undefined);
  assert.deepEqual(readEnvFile(paths.envFile), {});
});

test("browser start says whether Docker is missing or its daemon does not run", async () => {
  const paths = instancePaths(home, "browser-no-docker");
  writeConfig(paths, defaultConfig("browser-no-docker"));
  const missing: Exec = async () => ({ code: 127, stdout: "", stderr: "docker: not found" });
  await assert.rejects(startBrowser(paths, { exec: missing, say: () => {} }), /Docker is not installed/);
  const { exec, calls } = dockerExec({ daemon: "stopped" });
  await assert.rejects(startBrowser(paths, { exec, say: () => {} }), /Docker is installed, but its daemon does not run/);
  assert.ok(calls.some((c) => c.key === "docker info --format {{.ServerVersion}}"));
  assert.ok(!calls.some((c) => c.args[0] === "pull"));
});

test("browser start names the step when the browser from docker compose still runs", async () => {
  const paths = instancePaths(home, "browser-compose");
  writeConfig(paths, defaultConfig("browser-compose"));
  const { exec, calls } = dockerExec({ compose: "running" });
  await assert.rejects(startBrowser(paths, { exec, say: () => {} }), /docker rm -f flywheel-browser/);
  assert.ok(!calls.some((c) => c.args[0] === "pull" || c.args[0] === "run"));
});
