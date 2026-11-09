import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { addedMigrations, assertNewTag, contractingMigrations, contractSinceFor, lastTag, nextVersion, notesFor, releaseVersion, taggedPackage, withRelease } from "./release.mjs";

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

const withMemory = '{\n  "name": "@vectorize-io/hindsight-os",\n  "version": "0.2.0",\n  "hindsightOs": { "memoryPackage": "hindsight-api==1.2.0", "memoryImage": "ghcr.io/vectorize-io/hindsight:1.2.0" },\n  "files": ["dist"]\n}\n';

test("withRelease writes hindsightOs.contractSince, and keeps the memory service", () => {
  const contracted = withRelease(withMemory, "0.3.0", ["One change."], { contractSince: "0.3.0" });
  assert.deepEqual(JSON.parse(contracted).hindsightOs, { memoryPackage: "hindsight-api==1.2.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.2.0", contractSince: "0.3.0" });
  assert.match(contracted, /\n {2}"files": \["dist"\]\n/, "every other line stays as it was");
  assert.equal(contracted.split("\n").length, withMemory.split("\n").length + 1, "the notes add one line, and contractSince adds none");

  const later = withRelease(contracted, "0.4.0", ["Another change."], { contractSince: "0.4.0" });
  assert.equal(JSON.parse(later).hindsightOs.contractSince, "0.4.0");
  assert.equal(later.match(/contractSince/g)?.length, 1);
  const none = withRelease(contracted, "0.3.1", ["Another change."], { contractSince: null });
  assert.deepEqual(JSON.parse(none).hindsightOs, { memoryPackage: "hindsight-api==1.2.0", memoryImage: "ghcr.io/vectorize-io/hindsight:1.2.0" });
  assert.equal(withRelease(withMemory, "0.3.0", ["One change."]).includes("contractSince"), false, "no contractSince by default");
});

test("withRelease refuses a hindsightOs object on more than one line", () => {
  const multi = '{\n  "version": "0.1.0",\n  "hindsightOs": {\n    "memoryPackage": "hindsight-api==1.2.0"\n  }\n}\n';
  assert.throws(() => withRelease(multi, "0.2.0", ["One change."], { contractSince: "0.2.0" }), /the hindsightOs object is not on one line/);
  assert.throws(() => withRelease(multi, "0.2.0", ["One change."]), /the hindsightOs object is not on one line/);
});

test("withRelease refuses contractSince when package.json has no hindsightOs line", () => {
  assert.throws(() => withRelease('{\n  "version": "0.1.0",\n  "name": "x"\n}\n', "0.2.0", ["One change."], { contractSince: "0.2.0" }), /no "hindsightOs" line/);
});

test("contractSinceFor names this release when it contracts the schema, and carries the last one forward otherwise", () => {
  assert.equal(contractSinceFor({ hindsightOs: { contractSince: "0.2.0" } }, "0.3.0", true), "0.3.0");
  assert.equal(contractSinceFor({ hindsightOs: { contractSince: "0.2.0" } }, "0.3.0", false), "0.2.0");
  assert.equal(contractSinceFor({ hindsightOs: {} }, "0.3.0", false), null);
  assert.equal(contractSinceFor({}, "0.3.0", false), null);
  assert.equal(contractSinceFor({}, "0.3.0", true), "0.3.0");
});

function fakeGit(o) {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "describe") {
      if (o.tag === null) throw new Error("fatal: No names found");
      return `${o.tag}\n`;
    }
    if (args[0] === "diff") return o.added.join("\n") + "\n";
    if (args[0] === "ls-files") return o.all.join("\n") + "\n";
    if (args[0] === "show") {
      if (o.tagged === undefined) throw new Error("fatal: path does not exist");
      return o.tagged;
    }
    throw new Error(`unexpected git ${args.join(" ")}`);
  };
  return { git, calls };
}

test("lastTag names the newest release tag, and null when there is none", () => {
  const { git, calls } = fakeGit({ tag: "v0.2.0" });
  assert.equal(lastTag(git), "v0.2.0");
  assert.deepEqual(calls, ["describe --tags --abbrev=0 --match v*"]);
  assert.equal(lastTag(fakeGit({ tag: null }).git), null);
});

test("addedMigrations names the migrations added since the last release, and a rename never hides one", () => {
  const { git, calls } = fakeGit({ added: ["packages/db/migrations/0056_a.sql", "packages/db/migrations/meta/_journal.json", ""] });
  assert.deepEqual(addedMigrations(git, "v0.2.0"), ["packages/db/migrations/0056_a.sql"]);
  assert.deepEqual(calls, ["diff --name-only --no-renames --diff-filter=A v0.2.0 HEAD -- packages/db/migrations"]);
});

test("addedMigrations names every migration when there is no release yet", () => {
  const { git } = fakeGit({ all: ["packages/db/migrations/0000_baseline.sql", "packages/db/migrations/0056_a.sql"] });
  assert.deepEqual(addedMigrations(git, null), ["packages/db/migrations/0000_baseline.sql", "packages/db/migrations/0056_a.sql"]);
});

test("taggedPackage reads package.json as the last release tagged it, and null when there is no release", () => {
  const { git, calls } = fakeGit({ tagged: JSON.stringify({ version: "0.2.0", hindsightOs: { contractSince: "0.2.0" } }) });
  assert.deepEqual(taggedPackage(git, "v0.2.0"), { version: "0.2.0", hindsightOs: { contractSince: "0.2.0" } });
  assert.deepEqual(calls, ["show v0.2.0:packages/cli/package.json"]);
  assert.equal(taggedPackage(git, null), null);
  assert.equal(taggedPackage(fakeGit({}).git, "v0.0.1"), null, "a tag with no package.json");
});

test("contractingMigrations names each added file with a contract first line, and never a file up to 0055", () => {
  const files = {
    "packages/db/migrations/0026_drop_approvals_decisions.sql": "-- contract: 0.1.0\nDROP TABLE x;",
    "packages/db/migrations/0056_acknowledged_version.sql": 'ALTER TABLE "s" ADD COLUMN "v" text;',
    "packages/db/migrations/0057_drop_stage.sql": "-- contract: 0.2.0\nALTER TABLE \"t\" DROP COLUMN \"stage\";",
    "packages/db/migrations/0058_note.sql": "CREATE TABLE a (b text);\n-- contract: 0.2.0",
  };
  assert.deepEqual(contractingMigrations(Object.keys(files), (path) => files[path]), ["0057_drop_stage.sql"]);
  assert.deepEqual(contractingMigrations(["packages/db/migrations/0056_acknowledged_version.sql"], (path) => files[path]), []);
});

test("first releases the version in package.json as it is, and only when no release exists", () => {
  assert.equal(releaseVersion("0.1.0", "first", null), "0.1.0");
  assert.throws(() => releaseVersion("0.1.0", "first", "v0.1.0"), /v0\.1\.0 exists/);
  assert.equal(releaseVersion("0.1.0", "patch", "v0.1.0"), "0.1.1");
  assert.equal(releaseVersion("0.1.0", "next", null), "0.2.0-next.0");
});
