import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec } from "./exec";
import { fakeExec } from "../test/helpers";
import { download, latestOnChannel, notesOf } from "./registry";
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

test("download packs the version into the directory and returns the tarball", async () => {
  const exec: Exec & { calls: string[] } = Object.assign(
    async (file: string, args: readonly string[], options?: { cwd?: string | undefined }) => {
      exec.calls.push(`${[file, ...args].join(" ")} @ ${options?.cwd ?? ""}`);
      writeFileSync(join(dir, "vectorize-io-hindsight-os-0.2.0.tgz"), "");
      return { code: 0, stdout: "vectorize-io-hindsight-os-0.2.0.tgz\n", stderr: "" };
    },
    { calls: [] as string[] },
  );
  assert.equal(await download(exec, "0.2.0", dir), join(dir, "vectorize-io-hindsight-os-0.2.0.tgz"));
  assert.deepEqual(exec.calls, [`npm pack @vectorize-io/hindsight-os@0.2.0 @ ${dir}`]);
});

test("download names the version and npm's last line when it fails", async () => {
  const exec = fakeExec({ "npm pack @vectorize-io/hindsight-os@0.2.0": { code: 1, stderr: "npm ERR! 404\nnpm ERR! Not found\n" } });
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
