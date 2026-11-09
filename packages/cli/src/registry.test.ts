import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec } from "./exec";
import { fakeExec } from "../test/helpers";
import { checkChannel, download, latestOnChannel, notesOf } from "./registry";
import { PACKAGE_NAME } from "./version";

const dir = mkdtempSync(join(tmpdir(), "hos-registry-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("the package name comes from package.json and is the scoped name", () => {
  assert.equal(PACKAGE_NAME, "@vectorize-io/hindsight-os");
});

test("latestOnChannel reads the dist-tag of the channel", async () => {
  const latest = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "0.2.0\n" } });
  assert.equal(await latestOnChannel(latest, "latest"), "0.2.0");
  assert.deepEqual(latest.calls, ["npm view @vectorize-io/hindsight-os dist-tags.latest"]);

  const next = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.next": { stdout: "0.3.0-next.2\n" } });
  assert.equal(await latestOnChannel(next, "next"), "0.3.0-next.2");
});

test("latestOnChannel returns null on a non-zero exit or an answer that is not a version", async () => {
  assert.equal(await latestOnChannel(fakeExec({}), "latest"), null);
  assert.equal(await latestOnChannel(fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { code: 1, stdout: "0.2.0" } }), "latest"), null);
  assert.equal(await latestOnChannel(fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "not a version" } }), "latest"), null);
  assert.equal(await latestOnChannel(fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "" } }), "latest"), null);
});

test("notesOf reads the releaseNotes field of one version", async () => {
  const exec = fakeExec({ "npm view @vectorize-io/hindsight-os@0.2.0 releaseNotes --json": { stdout: '["One change.","Another change."]\n' } });
  assert.deepEqual(await notesOf(exec, "0.2.0"), ["One change.", "Another change."]);
  assert.equal(await notesOf(fakeExec({}), "0.2.0"), null);
  assert.equal(await notesOf(fakeExec({ "npm view @vectorize-io/hindsight-os@0.2.0 releaseNotes --json": { stdout: "" } }), "0.2.0"), null);
});

test("download packs the version into the directory and returns the file npm names", async () => {
  const into = mkdtempSync(join(dir, "pack-"));
  // A tarball from an earlier attempt is in the directory too. It must not be the answer.
  writeFileSync(join(into, "aaa-old-0.1.0.tgz"), "");
  const exec: Exec & { calls: string[] } = Object.assign(
    async (file: string, args: readonly string[], options?: { cwd?: string | undefined }) => {
      exec.calls.push(`${[file, ...args].join(" ")} @ ${options?.cwd ?? ""}`);
      writeFileSync(join(into, "vectorize-io-hindsight-os-0.2.0.tgz"), "");
      const report = JSON.stringify([{ id: "@vectorize-io/hindsight-os@0.2.0", filename: "vectorize-io-hindsight-os-0.2.0.tgz" }], null, 2);
      return { code: 0, stdout: `> a lifecycle script printed this\n${report}\n`, stderr: "" };
    },
    { calls: [] as string[] },
  );
  assert.equal(await download(exec, "0.2.0", into), join(into, "vectorize-io-hindsight-os-0.2.0.tgz"));
  assert.deepEqual(exec.calls, [`npm pack @vectorize-io/hindsight-os@0.2.0 --json @ ${into}`]);
});

test("download throws when npm names no file, or a file that is not there", async () => {
  const into = mkdtempSync(join(dir, "missing-"));
  writeFileSync(join(into, "other-0.2.0.tgz"), "");
  const silent = fakeExec({ "npm pack @vectorize-io/hindsight-os@0.2.0 --json": { stdout: "" } });
  await assert.rejects(download(silent, "0.2.0", into), /npm downloaded nothing for @vectorize-io\/hindsight-os@0\.2\.0/);
  const absent = fakeExec({ "npm pack @vectorize-io/hindsight-os@0.2.0 --json": { stdout: '[{"filename":"vectorize-io-hindsight-os-0.2.0.tgz"}]' } });
  await assert.rejects(download(absent, "0.2.0", into), /npm downloaded nothing/);
});

test("checkChannel says when npm cannot find the package, which is what a missing ~/.npmrc line causes", async () => {
  const missing = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { code: 1, stderr: "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@vectorize-io%2fhindsight-os\n" } });
  assert.deepEqual(await checkChannel(missing, "latest"), { version: null, problem: "no-access" });
  const refused = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { code: 1, stderr: "npm error code E401\nnpm error 401 Unauthorized\n" } });
  assert.deepEqual(await checkChannel(refused, "latest"), { version: null, problem: "no-access" });
  assert.deepEqual(await checkChannel(fakeExec({}), "latest"), { version: null, problem: "unreachable" });
  const offline = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { code: 1, stderr: "npm error code ENOTFOUND\n" } });
  assert.deepEqual(await checkChannel(offline, "latest"), { version: null, problem: "unreachable" });
  const found = fakeExec({ "npm view @vectorize-io/hindsight-os dist-tags.latest": { stdout: "0.2.0\n" } });
  assert.deepEqual(await checkChannel(found, "latest"), { version: "0.2.0", problem: null });
});

test("download names the version and npm's last line when it fails", async () => {
  const exec = fakeExec({ "npm pack @vectorize-io/hindsight-os@0.2.0 --json": { code: 1, stderr: "npm ERR! 404\nnpm ERR! Not found\n" } });
  await assert.rejects(download(exec, "0.2.0", mkdtempSync(join(dir, "empty-"))), /@vectorize-io\/hindsight-os@0\.2\.0.*Not found/);
});

test("no registry call ever names the bare package", async () => {
  const exec = fakeExec({});
  await latestOnChannel(exec, "latest");
  await latestOnChannel(exec, "next");
  await notesOf(exec, "0.2.0");
  await download(exec, "0.2.0", mkdtempSync(join(dir, "bare-"))).catch(() => undefined);
  assert.equal(exec.calls.length, 4);
  for (const call of exec.calls) {
    const names = call.split(" ").filter((word) => /hindsight-os/.test(word));
    assert.ok(names.length > 0, call);
    for (const name of names) assert.match(name, /^@vectorize-io\/hindsight-os(@|$)/, call);
  }
});
