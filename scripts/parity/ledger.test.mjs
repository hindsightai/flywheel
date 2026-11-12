import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { stringify } from "yaml";
import { hashText, sectionOf, hasNumber, validateLedger } from "./ledger.mjs";

const SOURCE = [
  "# Script craft",
  "",
  "## The turn",
  "",
  "Put the turn at second 40.",
  "Keep each beat under 3 seconds.",
  "",
  "## The close",
  "",
  ...Array.from({ length: 20 }, (_, i) => `Close rule ${i + 1}.`),
].join("\n");

const TARGET = ["# Writing a video script", "", "## The turn", "", "The turn comes at second 40.", "Each beat is under 3 seconds.", "", "## Other", "", "Use 70/30 here."].join("\n");

const passingCheck = (id) => `import { test } from "node:test";\ntest("${id} holds", () => {});\n`;
const failingCheck = (id) => `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("${id} holds", () => { assert.equal(1, 2); });\n`;

const TURN_TEXT = "Put the turn at second 40.\nKeep each beat under 3 seconds.";

function row(over = {}) {
  return {
    id: "craft.script-turn",
    area: "craft",
    kind: "method",
    source: "text/skills/script-craft/SKILL.md",
    heading: "The turn",
    hash: hashText(TURN_TEXT),
    lines: "5-6",
    numbers: ["40", "3"],
    target: "packages/skills/writing-a-video-script/SKILL.md",
    targetHeading: "The turn",
    check: "scripts/parity/checks/craft.test.mjs",
    status: "shipped",
    reason: "",
    ...over,
  };
}

/** Builds a repository in a temporary directory and validates its ledger. */
function run(rows, { files = {}, snapshot = true, check = passingCheck("craft.script-turn") } = {}) {
  const root = mkdtempSync(join(tmpdir(), "parity-ledger-"));
  try {
    const write = (rel, text) => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    };
    write("parity/ledger.yaml", stringify(rows));
    write("parity/uncited.yaml", "[]\n");
    write("packages/skills/writing-a-video-script/SKILL.md", TARGET);
    if (check !== null) write("scripts/parity/checks/craft.test.mjs", check);
    if (snapshot) {
      write("snap/text/skills/script-craft/SKILL.md", SOURCE);
      write("snap/manifest.json", JSON.stringify({ files: [{ path: "text/skills/script-craft/SKILL.md" }] }));
    }
    for (const [rel, text] of Object.entries(files)) write(rel, text);
    return validateLedger({ root, snapshotDir: join(root, "snap") });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const has = (result, re) => result.errors.some((e) => re.test(e));

test("a valid shipped row passes", () => {
  const r = run([row()]);
  assert.deepEqual(r.errors, []);
});

test("an empty ledger passes", () => {
  assert.deepEqual(run([]).errors, []);
});

test("an id that repeats fails", () => {
  assert.ok(has(run([row(), row()]), /craft\.script-turn.*repeats/));
});

test("an area, kind or status outside its list fails", () => {
  assert.ok(has(run([row({ area: "music" })]), /area "music"/));
  assert.ok(has(run([row({ kind: "idea" })]), /kind "idea"/));
  assert.ok(has(run([row({ status: "done" })]), /status "done"/));
});

test("a source that is not in manifest.json fails", () => {
  assert.ok(has(run([row({ source: "text/skills/other/SKILL.md" })]), /not in manifest\.json/));
});

test("a cited range longer than 12 lines fails when its heading section is longer", () => {
  const lines = Array.from({ length: 13 }, (_, i) => `Close rule ${i + 1}.`).join("\n");
  const r = run([row({ heading: "The close", hash: hashText(lines), lines: "10-22", numbers: [] })]);
  assert.ok(has(r, /13 lines/));
});

test("a long range passes when the whole heading section is 12 lines or fewer", () => {
  const source = ["## Short", "", "a", "", "b", "", "c", "", "d", "", "e", "", "f", "", "g", "", "h"].join("\n");
  const cited = source.split("\n").slice(1).join("\n");
  const r = run([row({ source: "text/short.md", heading: "Short", hash: hashText(cited), lines: "2-17", numbers: [] })], {
    files: {
      "snap/text/short.md": source,
      "snap/manifest.json": JSON.stringify({ files: [{ path: "text/short.md" }] }),
    },
  });
  assert.deepEqual(r.errors, []);
});

test("a wholeFile row is checked on its hash and lines, and wholeFile must be true or false", () => {
  assert.deepEqual(run([row({ wholeFile: true })]).errors, []);
  assert.ok(has(run([row({ wholeFile: true, hash: hashText("Put the turn at second 41.") })]), /no text .* has the hash/));
  assert.ok(has(run([row({ wholeFile: "yes" })]), /wholeFile "yes" is not true or false/));
});

test("a hash that no text in the source has fails", () => {
  assert.ok(has(run([row({ hash: hashText("Put the turn at second 41.") })]), /no text .* has the hash/));
});

test("the hash ignores changes in whitespace", () => {
  assert.equal(hashText("Put  the turn\n\n at second 40. "), hashText("Put the turn at second 40."));
});

test("a shipped row with no target, or a target heading that is not in the file, fails", () => {
  assert.ok(has(run([row({ target: "" })]), /has no target/));
  assert.ok(has(run([row({ targetHeading: "The twist" })]), /"The twist" is not a heading/));
});

test("a number that is not in the target section fails, matched on word boundaries", () => {
  assert.ok(has(run([row({ numbers: ["4"] })]), /number 4 is not in/));
  assert.ok(has(run([row({ numbers: ["70/30"] })]), /number 70\/30 is not in/));
  assert.deepEqual(run([row({ numbers: ["40", "3"] })]).errors, []);
});

test("hasNumber matches on word boundaries", () => {
  assert.equal(hasNumber("at second 40.", "40"), true);
  assert.equal(hasNumber("at second 140", "40"), false);
  assert.equal(hasNumber("at 40.5 seconds", "40"), false);
  assert.equal(hasNumber("take 1.5 times", "5"), false);
  assert.equal(hasNumber("split 70/30 now", "70/30"), true);
});

test("a shipped row whose check does not exist fails", () => {
  assert.ok(has(run([row()], { check: null }), /check .* does not exist/));
});

test("a shipped row whose check holds no test named with the row id fails", () => {
  assert.ok(has(run([row()], { check: passingCheck("craft.other") }), /no test whose name contains craft\.script-turn/));
});

test("a shipped row whose check fails when run fails", () => {
  assert.ok(has(run([row()], { check: failingCheck("craft.script-turn") }), /check .* failed/));
});

test("a channel row with status shipped fails", () => {
  assert.ok(has(run([row({ id: "youtube.channel-name", area: "youtube", kind: "channel" })]), /a channel row cannot be shipped/));
});

test("a dropped or onboarding row with no reason fails, and a dropped row needs approvedBy", () => {
  const open = { target: "", check: "", targetHeading: "", numbers: [] };
  assert.ok(has(run([row({ ...open, kind: "channel", status: "onboarding", reason: "" })]), /has no reason/));
  assert.ok(has(run([row({ ...open, status: "dropped", reason: "Out of scope" })]), /has no approvedBy/));
  assert.deepEqual(run([row({ ...open, status: "dropped", reason: "Out of scope", approvedBy: "Boss, 2026-11-12" })]).errors, []);
});

test("with no snapshot, the source and hash checks are skipped with a note", () => {
  const r = run([row({ source: "text/missing.md" })], { snapshot: false });
  assert.deepEqual(r.errors, []);
  assert.ok(r.notes.some((n) => /snapshot .* absent/.test(n)));
});

test("sectionOf ends a section at the next heading of the same level", () => {
  const s = sectionOf(SOURCE.split("\n"), "The turn");
  assert.deepEqual([s.start, s.end], [2, 7]);
  assert.equal(sectionOf(SOURCE.split("\n"), "Missing"), null);
});
