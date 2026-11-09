import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fakeExec, tempHome } from "../test/helpers";
import { childEnv, defaultConfig } from "./config";
import { instancePaths } from "./home";
import { checkForRelease, readReleaseFile, releaseFile, scheduleReleaseChecks } from "./release-check";

const { home, cleanup } = tempHome();
after(cleanup);

const NOW = new Date("2026-11-12T10:00:00.000Z");
const LATER = new Date("2026-11-13T10:00:00.000Z");

function instance(id: string) {
  const paths = instancePaths(home, id);
  mkdirSync(paths.root, { recursive: true });
  return paths;
}

test("checkForRelease writes the newer version and its notes to release.json", async () => {
  const paths = instance("newer");
  const exec = fakeExec({
    "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "0.3.0\n" },
    "npm view @vectorize-io/hindsight-os@0.3.0 releaseNotes --json": { stdout: '["Agents retry a failed run once."]' },
  });
  await checkForRelease(paths, defaultConfig("newer"), exec, { current: "0.2.1", now: () => NOW });
  assert.equal(releaseFile(paths), `${paths.root}/release.json`);
  assert.deepEqual(JSON.parse(readFileSync(releaseFile(paths), "utf8")), {
    checkedAt: NOW.toISOString(),
    channel: "latest",
    current: "0.2.1",
    latest: "0.3.0",
    notes: ["Agents retry a failed run once."],
  });
  assert.ok(exec.calls.every((call) => !call.startsWith("npm pack")), "the check never downloads");
});

test("checkForRelease writes null for latest and notes when the current version is the newest", async () => {
  const paths = instance("newest");
  const exec = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "0.2.1\n" } });
  await checkForRelease(paths, defaultConfig("newest"), exec, { current: "0.2.1", now: () => NOW });
  assert.deepEqual(readReleaseFile(paths), { checkedAt: NOW.toISOString(), channel: "latest", current: "0.2.1", latest: null, notes: null });
  assert.deepEqual(exec.calls, ["npm view @vectorize-io/hindsight-os dist-tags.latest"], "no notes are read for no new version");
});

test("checkForRelease follows the channel in config.json", async () => {
  const paths = instance("next");
  const exec = fakeExec({
    "npm view @vectorize-io/hindsight-os dist-tags.next": { stdout: "0.3.0-next.1\n" },
    "npm view @vectorize-io/hindsight-os@0.3.0-next.1 releaseNotes --json": { code: 1 },
  });
  await checkForRelease(paths, { ...defaultConfig("next"), release: { channel: "next" } }, exec, { current: "0.2.1", now: () => NOW });
  assert.deepEqual(readReleaseFile(paths), { checkedAt: NOW.toISOString(), channel: "next", current: "0.2.1", latest: "0.3.0-next.1", notes: [] });
});

test("a failed check keeps the previous answer and records when it failed", async () => {
  const paths = instance("failed");
  const ok = fakeExec({
    "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "0.3.0\n" },
    "npm view @vectorize-io/hindsight-os@0.3.0 releaseNotes --json": { stdout: '["One change."]' },
  });
  await checkForRelease(paths, defaultConfig("failed"), ok, { current: "0.2.1", now: () => NOW });
  await checkForRelease(paths, defaultConfig("failed"), fakeExec({}), { current: "0.2.1", now: () => LATER });
  assert.deepEqual(readReleaseFile(paths), {
    checkedAt: NOW.toISOString(),
    channel: "latest",
    current: "0.2.1",
    latest: "0.3.0",
    notes: ["One change."],
    checkFailedAt: LATER.toISOString(),
  });
  // The next good check clears the failure.
  await checkForRelease(paths, defaultConfig("failed"), ok, { current: "0.2.1", now: () => LATER });
  assert.equal(readReleaseFile(paths)?.checkFailedAt, undefined);
});

test("a failed first check writes a file that says only that it failed", async () => {
  const paths = instance("first-failed");
  await checkForRelease(paths, defaultConfig("first-failed"), fakeExec({}), { current: "0.2.1", now: () => NOW });
  assert.deepEqual(readReleaseFile(paths), { checkedAt: null, channel: "latest", current: "0.2.1", latest: null, notes: null, checkFailedAt: NOW.toISOString() });
});

test("readReleaseFile returns null for a missing or unreadable file", () => {
  const paths = instance("unreadable");
  assert.equal(readReleaseFile(paths), null);
  writeFileSync(releaseFile(paths), "{not json");
  assert.equal(readReleaseFile(paths), null);
});

test("the supervisor checks 1 minute after start and then every 24 hours", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    let checks = 0;
    const stop = scheduleReleaseChecks(async () => {
      checks += 1;
    });
    mock.timers.tick(59_000);
    assert.equal(checks, 0);
    mock.timers.tick(1_000);
    assert.equal(checks, 1);
    mock.timers.tick(24 * 60 * 60 * 1000 - 1);
    assert.equal(checks, 1);
    mock.timers.tick(1);
    assert.equal(checks, 2);
    mock.timers.tick(24 * 60 * 60 * 1000);
    assert.equal(checks, 3);
    stop();
    mock.timers.tick(48 * 60 * 60 * 1000);
    assert.equal(checks, 3, "a stopped schedule runs no more checks");
  } finally {
    mock.timers.reset();
  }
});

test("a check that throws does not stop the schedule", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    let checks = 0;
    const errors: string[] = [];
    const stop = scheduleReleaseChecks(
      async () => {
        checks += 1;
        throw new Error("disk full");
      },
      { onError: (err) => errors.push(err instanceof Error ? err.message : String(err)) },
    );
    mock.timers.tick(60_000);
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(24 * 60 * 60 * 1000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(checks, 2);
    assert.deepEqual(errors, ["disk full", "disk full"]);
    stop();
  } finally {
    mock.timers.reset();
  }
});

test("childEnv names the release file and the notes of the running package", () => {
  const paths = instance("env");
  const env = childEnv(paths, defaultConfig("env"), {});
  assert.equal(env.HOS_RELEASE_FILE, releaseFile(paths));
  assert.ok(env.HOS_RELEASE_NOTES_FILE?.endsWith("package.json"));
  assert.ok(existsSync(env.HOS_RELEASE_NOTES_FILE!));
  const workspace = childEnv(paths, defaultConfig("env"), {}, { workspace: true });
  assert.equal(workspace.HOS_RELEASE_NOTES_FILE, undefined, "the workspace has no release notes");
});
