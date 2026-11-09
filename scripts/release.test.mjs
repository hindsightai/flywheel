import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { assertNewTag, nextVersion, notesFor, withRelease } from "./release.mjs";

const dir = mkdtempSync(join(tmpdir(), "hos-release-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function notesFile(text) {
  const file = join(dir, `notes-${Math.random().toString(36).slice(2)}.md`);
  writeFileSync(file, text);
  return file;
}

test("next starts a pre-release of the next minor version, then counts up", () => {
  assert.equal(nextVersion("0.1.0", "next"), "0.2.0-next.0");
  assert.equal(nextVersion("0.2.0-next.0", "next"), "0.2.0-next.1");
  assert.equal(nextVersion("0.2.0-next.9", "next"), "0.2.0-next.10");
});

test("minor, patch and major release a pre-release as itself, and bump a release", () => {
  assert.equal(nextVersion("0.2.0-next.1", "minor"), "0.2.0");
  assert.equal(nextVersion("0.2.0", "patch"), "0.2.1");
  assert.equal(nextVersion("0.2.1", "minor"), "0.3.0");
  assert.equal(nextVersion("0.2.1", "major"), "1.0.0");
  assert.equal(nextVersion("1.0.0-next.3", "major"), "1.0.0");
  assert.equal(nextVersion("0.2.1-next.0", "patch"), "0.2.1");
  assert.equal(nextVersion("0.2.1-next.0", "minor"), "0.3.0");
});

test("nextVersion refuses a version or a kind it does not know", () => {
  assert.throws(() => nextVersion("one", "patch"), /Not a version: one/);
  assert.throws(() => nextVersion("0.1.0", "huge"), /major, minor, patch or next/);
});

test("notesFor returns the lines of one section, with no bullets", () => {
  const file = notesFile(
    [
      "# Release notes",
      "",
      "Text before the first section is not a note.",
      "",
      "## 0.2.0",
      "",
      "- The sidebar says when a new version exists.",
      "- `hindsight-os update` backs up your data first.",
      "",
      "Before you upgrade: stop any agent you started by hand.",
      "",
      "## 0.1.0",
      "",
      "- The first version you can install with one command.",
      "",
    ].join("\n"),
  );
  assert.deepEqual(notesFor(file, "0.2.0"), [
    "The sidebar says when a new version exists.",
    "`hindsight-os update` backs up your data first.",
    "Before you upgrade: stop any agent you started by hand.",
  ]);
  assert.deepEqual(notesFor(file, "0.1.0"), ["The first version you can install with one command."]);
});

test("notesFor throws when the section is missing or empty, and names the version", () => {
  const file = notesFile("## 0.3.0\n\n## 0.2.0\n\n- One change.\n");
  assert.throws(() => notesFor(file, "0.4.0"), /no section for 0\.4\.0/);
  assert.throws(() => notesFor(file, "0.3.0"), /section for 0\.3\.0 is empty/);
  assert.throws(() => notesFor(file, "0.2"), /no section for 0\.2\b/);
});

test("withRelease sets the version and the notes and keeps every other line as it was", () => {
  const before = '{\n  "name": "@vectorize-io/hindsight-os",\n  "version": "0.1.0",\n  "bin": { "hindsight-os": "./dist/index.js" },\n  "files": ["dist"]\n}\n';
  const once = withRelease(before, "0.2.0-next.0", ["One change.", 'A "quoted" change.']);
  assert.deepEqual(JSON.parse(once), { name: "@vectorize-io/hindsight-os", version: "0.2.0-next.0", releaseNotes: ["One change.", 'A "quoted" change.'], bin: { "hindsight-os": "./dist/index.js" }, files: ["dist"] });
  assert.match(once, /\n {2}"bin": \{ "hindsight-os": "\.\/dist\/index\.js" \},\n/);

  const twice = withRelease(once, "0.2.0-next.1", ["Another change."]);
  assert.deepEqual(JSON.parse(twice).releaseNotes, ["Another change."]);
  assert.equal(JSON.parse(twice).version, "0.2.0-next.1");
  assert.equal(twice.match(/releaseNotes/g)?.length, 1);
});

test("withRelease throws when the result does not hold the version and the notes", () => {
  assert.throws(() => withRelease('{\n  "name": "x",\n  "version": "0.1.0"\n}\n', "0.2.0", ["One change."]), /no "version" line/);
  // A version line that is not the top-level one leaves the top-level version as it was.
  const nested = '{\n  "name": "x",\n  "engines": {\n    "version": "1",\n    "node": ">=22"\n  },\n  "version": "0.1.0"\n}\n';
  assert.throws(() => withRelease(nested, "0.2.0", ["One change."]), /package\.json would hold version 0\.1\.0/);
});

test("assertNewTag refuses a version whose tag exists", () => {
  const calls = [];
  const exists = (args) => {
    calls.push(args.join(" "));
    return true;
  };
  assert.throws(() => assertNewTag("0.2.0", exists), /tag v0\.2\.0 exists/);
  assert.deepEqual(calls, ["rev-parse -q --verify refs/tags/v0.2.0"]);
  assert.doesNotThrow(() => assertNewTag("0.2.0", () => false));
});
