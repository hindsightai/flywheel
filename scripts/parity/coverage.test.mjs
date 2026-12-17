import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { hashText } from "./ledger.mjs";
import { coverage, documentUnit } from "./coverage.mjs";

const MEDIA = "146b895a-96d1-4eb7-8042-5709ac969235";
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "coverage.mjs");

const AGENTS = JSON.stringify([{ id: "a1", companyId: MEDIA, name: "Editor", adapterConfig: { args: ["--x", "--y"] } }], null, 2);

const SKILL = ["---", "name: script-craft", "---", "# Script craft", "", "Put the turn at second 40.", "Keep each beat under 3 seconds.", "", "Read MEDA-123 first.", "TOKEN=<secret>"].join("\n");

function row(over = {}) {
  return {
    id: "craft.script-turn",
    area: "craft",
    kind: "method",
    source: "text/skills/script-craft/SKILL.md",
    hash: hashText("Put the turn at second 40.\nKeep each beat under 3 seconds."),
    lines: "6-7",
    numbers: [],
    status: "open",
    ...over,
  };
}

/** Builds a snapshot in a temporary directory and runs coverage on it. */
function run({ files = {}, rows = [], uncited = [], ledgers = null, snapshot = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "parity-coverage-"));
  try {
    const write = (rel, text) => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    };
    const all = { "api/agents.MEDA.json": AGENTS, ...files };
    if (snapshot) {
      for (const [rel, text] of Object.entries(all)) write(`snap/${rel}`, text);
      const manifest = { organizations: [{ id: MEDIA, prefix: "MEDA" }], files: Object.entries(all).map(([path, text]) => ({ path, sha256: createHash("sha256").update(text).digest("hex") })) };
      write("snap/manifest.json", JSON.stringify(manifest));
    }
    const ledgerPaths = [];
    for (const [i, rs] of (ledgers ?? [rows]).entries()) {
      write(`ledger${i}.yaml`, stringify(rs));
      ledgerPaths.push(join(root, `ledger${i}.yaml`));
    }
    write("uncited.yaml", stringify(uncited));
    return coverage({ snapshotDir: join(root, "snap"), ledgerPaths, uncitedPaths: [join(root, "uncited.yaml")] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const fileOf = (r, path) => r.files.find((f) => f.path === path);
const linesOf = (r, path) => (fileOf(r, path)?.uncovered ?? []).map((u) => u.lines);
const namesOf = (r, path) => (fileOf(r, path)?.uncovered ?? []).map((u) => u.unit);
const hasError = (r, re) => r.errors.some((e) => re.test(e));
const skill = (text = SKILL) => ({ "text/skills/script-craft/SKILL.md": text });

test("the scope is the media network only", () => {
  const r = run({
    files: {
      "text/agents/a1.md": "Edit the cut.",
      "text/agents/a1/HEARTBEAT.md": "Wake each hour.",
      "text/agents/b9.md": "Another organization.",
      "text/skills/orgs/x/SKILL.md": "Another organization.",
      "text/tools/t/README.md": "A tool.",
      "text/host/crontab.txt": "0 * * * * run",
      "text/starter/deploy/x.yml": "a: 1",
      "api/agents.MED.json": AGENTS,
      "api/organizations.json": "[]",
      "api/plugins.json": "[]",
    },
  });
  const paths = r.files.map((f) => f.path).sort();
  assert.deepEqual(paths, ["api/agents.MEDA.json", "text/agents/a1.md", "text/agents/a1/HEARTBEAT.md", "text/host/crontab.txt", "text/starter/deploy/x.yml", "text/tools/t/README.md"]);
});

test("text: each line that holds text and that no row covers is reported", () => {
  const r = run({ files: skill() });
  // A blank line joins the ranges on each side of it.
  assert.deepEqual(linesOf(r, "text/skills/script-craft/SKILL.md"), ["1-10"]);
  assert.equal(r.ok, false);
});

test("text: a row covers the lines whose text it hashes, found by hash when the hint is wrong", () => {
  const r = run({ files: skill(), rows: [row({ lines: "1-2" })] });
  assert.deepEqual(linesOf(r, "text/skills/script-craft/SKILL.md"), ["1-4", "9-10"]);
});

test("text: a row with a heading finds its text inside that section", () => {
  const text = ["## A", "", "Same line.", "", "## B", "", "Same line."].join("\n");
  const r = run({ files: skill(text), rows: [row({ heading: "B", hash: hashText("Same line."), lines: "" })] });
  assert.deepEqual(linesOf(r, "text/skills/script-craft/SKILL.md"), ["1-5"]);
});

test("text: a row's hash covers the same text in every other file of the scope", () => {
  const copy = ["Intro.", "Put the turn  at second 40.", "  Keep each beat under 3 seconds.", "Outro."].join("\n");
  const merged = ["Put the turn at second 40. Keep each beat under 3 seconds."].join("\n");
  const r = run({ files: { ...skill(), "text/agents/a1.md": copy, "text/agents/a1/OTHER.md": merged }, rows: [row()] });
  assert.deepEqual(linesOf(r, "text/agents/a1.md"), ["1", "4"]);
  assert.deepEqual(linesOf(r, "text/agents/a1/OTHER.md"), ["1"]);
});

test("text: the file types that the rule counts", () => {
  const r = run({
    files: {
      "text/host/a.toml": "x = 1",
      "text/host/b.service": "[Unit]",
      "text/host/c.cjs": "module.exports = 1;",
      "text/host/Dockerfile": "FROM node",
      "text/tools/t/conf.json": "{\"a\": 1}",
      "text/tools/t/run": "#!/bin/sh\necho hi",
      "text/tools/t/x.png": "binary",
    },
  });
  for (const p of ["text/host/a.toml", "text/host/b.service", "text/host/c.cjs", "text/host/Dockerfile", "text/tools/t/conf.json"]) assert.equal(fileOf(r, p)?.rule, "text", p);
  assert.equal(fileOf(r, "text/tools/t/run")?.rule, "code");
  assert.equal(fileOf(r, "text/tools/t/x.png"), undefined);
});

test("text: lock, sql, conf, .example and Dockerfile files are text, and css and svg are not counted", () => {
  const paths = ["text/tools/t/package-lock.lock", "text/starter/deploy/init.sql", "text/host/nginx.conf", "text/host/jobs.env.example", "text/starter/deploy/Dockerfile.worker", "text/tools/t/bin/Dockerfile"];
  const files = Object.fromEntries(paths.map((p) => [p, "FROM node"]));
  const r = run({ files: { ...files, "text/tools/t/a.css": "a {}", "text/tools/t/b.svg": "<svg/>" } });
  for (const p of paths) assert.equal(fileOf(r, p)?.rule, "text", p);
  assert.equal(fileOf(r, "text/tools/t/a.css"), undefined);
  assert.equal(r.summary.notCounted[".css"], 1);
  assert.equal(r.summary.notCounted[".svg"], 1);
  const entry = run({ files, uncited: [{ source: "text/host/jobs.env.example", lines: "1", reason: "heading" }] });
  assert.ok(!hasError(entry, /not in the scope/));
});

test("text: a line of only brackets, braces, commas and colons is not counted, the same as a blank line", () => {
  const text = ["{", '  "a": [', "    1", "  ],", '  "b": {', "  },", "  : ,", "}"].join("\n");
  const r = run({ files: { "text/tools/t/conf.json": text } });
  // A punctuation line joins the ranges on each side of it.
  assert.deepEqual(linesOf(r, "text/tools/t/conf.json"), ["2-5"]);
  assert.equal(r.summary.textLines, 3);
});

test("uncited: an entry that spans more than 5 lines fails", () => {
  const text = ["# A", "# B", "# C", "# D", "# E", "# F"].join("\n");
  const r = run({ files: skill(text), uncited: [{ source: "text/skills/script-craft/SKILL.md", lines: "1-6", reason: "heading" }] });
  assert.ok(hasError(r, /spans 6 lines/));
  assert.deepEqual(linesOf(r, "text/skills/script-craft/SKILL.md"), ["1-6"]);
});

test("uncited: a reason outside the list fails", () => {
  const r = run({ files: skill(), uncited: [{ source: "text/skills/script-craft/SKILL.md", lines: "4", reason: "boring" }] });
  assert.ok(hasError(r, /reason "boring"/));
});

const fits = (reason, lines, text = SKILL, source = "text/skills/script-craft/SKILL.md") => {
  const files = source === "text/skills/script-craft/SKILL.md" ? skill(text) : { [source]: text };
  const r = run({ files, uncited: [{ source, lines, reason }] });
  return { ok: !hasError(r, new RegExp(`does not fit|is only valid`)), r };
};

test("uncited heading: fits a line that starts with #, not a line of text", () => {
  assert.equal(fits("heading", "4").ok, true);
  assert.equal(fits("heading", "6").ok, false);
});

test("uncited heading: fits a line in capitals with at least 3 letters", () => {
  const text = ["PREAMBLE", "UNIT LOAD ACTIVE SUB DESCRIPTION", "OK", "Not A HEADING", "NO-2"].join("\n");
  assert.equal(fits("heading", "1-2", text).ok, true);
  assert.equal(fits("heading", "3", text).ok, false);
  assert.equal(fits("heading", "4", text).ok, false);
  assert.equal(fits("heading", "5", text).ok, false);
});

test("uncited blank: fits an empty line, not a line of text", () => {
  assert.equal(fits("blank", "5").ok, true);
  assert.equal(fits("blank", "6").ok, false);
});

test("uncited blank: fits a line of only brackets, braces, commas and colons", () => {
  const text = ["{", "  },", "  ],", "]", ' "a": 1'].join("\n");
  assert.equal(fits("blank", "1-4", text).ok, true);
  assert.equal(fits("blank", "5", text).ok, false);
});

test("uncited front-matter: fits the leading --- block, not the lines after it", () => {
  const { ok, r } = fits("front-matter", "1-3");
  assert.equal(ok, true);
  assert.deepEqual(linesOf(r, "text/skills/script-craft/SKILL.md"), ["4-10"]);
  assert.equal(fits("front-matter", "3-4").ok, false);
  assert.equal(fits("front-matter", "1", "No front matter.\n---").ok, false);
});

test("uncited secret-name: fits a line that holds <secret>, not other lines", () => {
  assert.equal(fits("secret-name", "10").ok, true);
  assert.equal(fits("secret-name", "9").ok, false);
});

test("uncited issue-number: fits a line that holds an identifier like MEDA-123, not other lines", () => {
  assert.equal(fits("issue-number", "9").ok, true);
  assert.equal(fits("issue-number", "10").ok, false);
});

test("uncited identity: fits a line of an api file, not a line of a text file", () => {
  const { ok, r } = fits("identity", "3", AGENTS, "api/agents.MEDA.json");
  assert.equal(ok, true);
  assert.ok(!namesOf(r, "api/agents.MEDA.json").includes("id"));
  assert.equal(fits("identity", "6").ok, false);
});

test("uncited identity: is valid in a file under text/host/, and invalid in other text files", () => {
  const text = "run 1a2b3c on agent a1, unit dev-sda.device";
  assert.equal(fits("identity", "1", text, "text/host/units.txt").ok, true);
  assert.equal(fits("identity", "1", text, "text/tools/t/units.txt").ok, false);
});

test("uncited identity: is valid in a lock file, for its hash pins", () => {
  const lock = "    --hash=sha256:3f9a0c1d2e4b5a6978";
  assert.equal(fits("identity", "1", lock, "text/starter/deploy/tts/requirements.lock").ok, true);
});

test("uncited: an entry whose source is not in the scope fails", () => {
  const r = run({ files: skill(), uncited: [{ source: "text/skills/missing.md", lines: "1", reason: "blank" }] });
  assert.ok(hasError(r, /missing\.md is not in the scope/));
});

const CLI = [
  "import argparse",
  "THRESHOLD_DB = -14",
  "MAX_RETRIES = 3",
  "SAMPLE_RATE = 48000",
  "def main():",
  "    p = argparse.ArgumentParser()",
  "    sub = p.add_subparsers()",
  '    sub.add_parser("check")',
  "    sub.add_parser('fix', help='Fix it')",
  'if __name__ == "__main__":',
  "    main()",
].join("\n");
const README = "# QC\n\nThe loudness check fails below THRESHOLD_DB. It retries 3 times.";

const tool = (over = {}) => row({ id: "tools.qc-check", area: "tools", kind: "tool", source: "text/tools/business-tools/qc/qc.py", hash: hashText('    sub.add_parser("check")'), lines: "8", ...over });

test("code: each argparse subcommand and the __main__ entry need a tool row whose source is the file", () => {
  const r = run({ files: { "text/tools/business-tools/qc/qc.py": CLI } });
  const names = namesOf(r, "text/tools/business-tools/qc/qc.py");
  for (const n of ["entry check", "entry fix", "entry __main__"]) assert.ok(names.includes(n), n);
});

test("code: a tool row that names the subcommand covers it, and a row of another kind does not", () => {
  const covered = run({ files: { "text/tools/business-tools/qc/qc.py": CLI }, rows: [tool()] });
  assert.ok(!namesOf(covered, "text/tools/business-tools/qc/qc.py").includes("entry check"));
  assert.ok(namesOf(covered, "text/tools/business-tools/qc/qc.py").includes("entry fix"));
  const method = run({ files: { "text/tools/business-tools/qc/qc.py": CLI }, rows: [tool({ kind: "method" })] });
  assert.ok(namesOf(method, "text/tools/business-tools/qc/qc.py").includes("entry check"));
});

test("code: a file with one entry point is covered by any tool row whose source is that file", () => {
  const r = run({ files: { "text/tools/t/bin/run": "#!/bin/sh\nexec x" }, rows: [tool({ id: "tools.run", source: "text/tools/t/bin/run", hash: hashText("exec x"), lines: "2" })] });
  assert.deepEqual(namesOf(r, "text/tools/t/bin/run"), []);
});

test("code: a bin file, a shebang, commander commands and package.json bin and scripts are entry points", () => {
  const r = run({
    files: {
      "text/tools/t/bin/tool.js": "run();",
      "text/tools/t/go.sh": "#!/bin/bash\necho go",
      "text/tools/t/lib.sh": "helper() { :; }",
      "text/tools/t/cli.mjs": 'program.command("render <file>").action(r);\nyargs.command(\'probe\', "Probe it");',
      "text/tools/t/package.json": JSON.stringify({ name: "t", bin: { "t-cli": "cli.mjs" }, scripts: { build: "tsc" } }, null, 2),
    },
  });
  assert.deepEqual(namesOf(r, "text/tools/t/bin/tool.js"), ["entry bin"]);
  assert.deepEqual(namesOf(r, "text/tools/t/go.sh"), ["entry #!"]);
  assert.equal(fileOf(r, "text/tools/t/lib.sh"), undefined);
  assert.deepEqual(namesOf(r, "text/tools/t/cli.mjs").sort(), ["entry probe", "entry render"]);
  const pkg = namesOf(r, "text/tools/t/package.json");
  assert.ok(pkg.includes("entry bin t-cli") && pkg.includes("entry script build"), pkg.join(", "));
});

test("code: other code lines are not counted", () => {
  const r = run({ files: { "text/tools/t/util.py": "def helper():\n    return 2\n" } });
  assert.equal(fileOf(r, "text/tools/t/util.py"), undefined);
});

test("code: a constant that a README of the tool names needs a row with that number", () => {
  const files = { "text/tools/business-tools/qc/qc.py": CLI, "text/tools/business-tools/qc/README.md": README };
  const names = namesOf(run({ files }), "text/tools/business-tools/qc/qc.py");
  assert.ok(names.includes("constant THRESHOLD_DB = -14"), "named by NAME");
  assert.ok(names.includes("constant MAX_RETRIES = 3"), "named by number");
  assert.ok(!names.includes("constant SAMPLE_RATE = 48000"), "not named");
  const covered = run({ files, rows: [tool({ id: "tools.qc-loudness", kind: "rule", hash: hashText("THRESHOLD_DB = -14"), lines: "2", numbers: ["-14"] })] });
  assert.ok(!namesOf(covered, "text/tools/business-tools/qc/qc.py").includes("constant THRESHOLD_DB = -14"));
});

test("code: a README outside the tool folder does not make a constant a threshold", () => {
  const files = { "text/tools/business-tools/qc/qc.py": CLI, "text/tools/business-tools/README.md": README, "text/tools/business-tools/other/README.md": README };
  const names = namesOf(run({ files }), "text/tools/business-tools/qc/qc.py");
  assert.ok(!names.some((n) => n.startsWith("constant")), names.join(", "));
});

test("code: a tool row on one byte copy of a file covers the entry points of the other copy", () => {
  const files = { "text/tools/business-tools/bin/qc": CLI, "text/tools/business-tools/qc/qc.py": CLI, "text/tools/business-tools/qc/README.md": README };
  const before = run({ files });
  assert.ok(namesOf(before, "text/tools/business-tools/bin/qc").includes("entry check"));
  const r = run({ files, rows: [tool({ note: "check, fix and __main__" })] });
  assert.deepEqual(namesOf(r, "text/tools/business-tools/bin/qc").filter((n) => n.startsWith("entry")), []);
  assert.deepEqual(namesOf(r, "text/tools/business-tools/qc/qc.py").filter((n) => n.startsWith("entry")), []);
});

test("code: a row with the number on one byte copy covers the threshold of the other copy", () => {
  const files = { "text/tools/business-tools/qc/bin/qc": CLI, "text/tools/business-tools/qc/qc.py": CLI, "text/tools/business-tools/qc/README.md": README };
  const r = run({ files, rows: [tool({ id: "tools.qc-loudness", kind: "rule", hash: hashText("THRESHOLD_DB = -14"), lines: "2", numbers: ["-14"] })] });
  assert.ok(!namesOf(r, "text/tools/business-tools/qc/bin/qc").includes("constant THRESHOLD_DB = -14"));
  assert.ok(namesOf(r, "text/tools/business-tools/qc/bin/qc").includes("constant MAX_RETRIES = 3"));
  const other = run({ files: { ...files, "text/tools/business-tools/qc/qc.py": `${CLI}\n` }, rows: [tool({ id: "tools.qc-loudness", kind: "rule", hash: hashText("THRESHOLD_DB = -14"), lines: "2", numbers: ["-14"] })] });
  assert.ok(namesOf(other, "text/tools/business-tools/qc/bin/qc").includes("constant THRESHOLD_DB = -14"));
});

const DATA = ["[", '  { "type": "record", "at": 1 },', '  { "type": "record", "at": 2 },', '  { "type": "record", "at": 3 }', "]"].join("\n");
const whole = (source, over = {}) => row({ id: "tools.records", area: "tools", kind: "rule", source, hash: hashText('  { "type": "record", "at": 1 },'), lines: "2", wholeFile: true, ...over });

test("wholeFile: a row covers each line of a json data file", () => {
  const big = ["[", ...Array.from({ length: 510 }, (_, i) => `  { "at": ${i} },`), "]"].join("\n");
  for (const source of ["text/tools/t/fixtures/run.json", "text/tools/t/index.json"]) {
    const r = run({ files: { [source]: DATA }, rows: [whole(source)] });
    assert.deepEqual(r.errors, [], source);
    assert.equal(fileOf(r, source), undefined, source);
  }
  const r = run({ files: { "text/tools/t/big.json": big }, rows: [whole("text/tools/t/big.json", { hash: hashText('  { "at": 0 },') })] });
  assert.deepEqual(r.errors, []);
  assert.equal(fileOf(r, "text/tools/t/big.json"), undefined);
});

test("wholeFile: on a file that is not a json data file, the row fails and covers only its range", () => {
  const md = DATA.replace(/^\[|\]$/g, "#");
  for (const [source, text] of [["text/tools/t/small.json", DATA], ["text/tools/t/fixtures/run.md", md]]) {
    const r = run({ files: { [source]: text }, rows: [whole(source)] });
    assert.ok(hasError(r, /row tools\.records: .*wholeFile/), source);
    assert.ok(linesOf(r, source).length > 0, source);
  }
});

const API = JSON.stringify([{ id: "a1", companyId: MEDIA, name: "Editor", adapterConfig: { args: ["--x"], model: "m" }, tags: [{ k: 1 }, { k: 2 }] }], null, 2);

test("api: the unit is a key path with the array indexes removed", () => {
  const r = run({ files: { "api/agents.MEDA.json": API } });
  assert.deepEqual(namesOf(r, "api/agents.MEDA.json").sort(), ["adapterConfig", "adapterConfig.args", "adapterConfig.model", "companyId", "id", "name", "tags", "tags.k"]);
});

test("api: a row whose range holds a line with the key, or an uncited entry, covers the key path", () => {
  const lines = API.split("\n");
  const at = lines.findIndex((l) => l.includes('"model"'));
  const k = lines.findIndex((l) => l.includes('"k": 2'));
  const r = run({
    files: { "api/agents.MEDA.json": API },
    rows: [row({ id: "harness.model", area: "harness", kind: "harness", source: "api/agents.MEDA.json", hash: hashText(lines[at]), lines: `${at + 1}` })],
    uncited: [{ source: "api/agents.MEDA.json", lines: `${k + 1}`, reason: "identity" }],
  });
  const names = namesOf(r, "api/agents.MEDA.json");
  assert.ok(!names.includes("adapterConfig.model"));
  assert.ok(!names.includes("tags.k"));
  assert.ok(names.includes("name"));
});

test("documents: the unit is the document key with its topic suffix removed", () => {
  assert.equal(documentUnit("short-facts-ford-pinto-memo"), "short-facts");
  assert.equal(documentUnit("script-rev4"), "script");
  assert.equal(documentUnit("artifact-review-0b6c9a2e-1f2d-4c3e-9a8b-7c6d5e4f3a2b"), "artifact-review");
  assert.equal(documentUnit("fact-sheet-addendum"), "fact-sheet-addendum");
});

test("documents: each unit needs a row of that file whose id or note names it", () => {
  const docs = JSON.stringify([
    { issueId: "i1", identifier: "MEDA-1", documents: [{ key: "script" }, { key: "script-rev2" }, { key: "short-facts-tulip-mania" }] },
    { issueId: "i2", identifier: "MEDA-2", documents: [{ key: "fact-sheet" }, { key: "fact-sheet-addendum" }] },
  ], null, 2);
  const base = { area: "youtube", kind: "method", source: "api/documents.MEDA.json", hash: hashText('    "issueId": "i1",'), lines: "3" };
  const r = run({
    files: { "api/documents.MEDA.json": docs },
    rows: [row({ ...base, id: "youtube.doc-script" }), row({ ...base, id: "youtube.docs", note: "The short-facts document of each topic." }), row({ ...base, id: "youtube.fact-sheet-addendum" })],
  });
  assert.deepEqual(namesOf(r, "api/documents.MEDA.json"), ["document fact-sheet"]);
});

test("the uncovered ranges of a file are capped at 20, with a count of the rest", () => {
  const text = Array.from({ length: 30 }, (_, i) => `Line ${i}.`).join("\n\n#\n");
  const r = run({ files: skill(text), uncited: [] });
  const f = fileOf(r, "text/skills/script-craft/SKILL.md");
  assert.equal(f.uncovered.length, 1);
  const many = Array.from({ length: 30 }, (_, i) => `Line ${i}.\n\n# h${i}`).join("\n");
  const entries = Array.from({ length: 30 }, (_, i) => ({ source: "text/skills/script-craft/SKILL.md", lines: `${i * 3 + 3}`, reason: "heading" }));
  const g = fileOf(run({ files: skill(many), uncited: entries }), "text/skills/script-craft/SKILL.md");
  assert.equal(g.uncovered.length, 20);
  assert.equal(g.more, 10);
});

test("rows from more than one ledger are merged", () => {
  const second = row({ id: "craft.front", hash: hashText("---\nname: script-craft\n---\n# Script craft"), lines: "1-4" });
  const r = run({ files: skill(), ledgers: [[row()], [second]] });
  assert.deepEqual(linesOf(r, "text/skills/script-craft/SKILL.md"), ["9-10"]);
});

test("with no snapshot, coverage prints a note and passes", () => {
  const r = run({ snapshot: false });
  assert.equal(r.ok, true);
  assert.ok(r.notes.some((n) => /snapshot .* absent/.test(n)));
});

test("the command exits 1 on an uncovered line and prints json with --json", () => {
  const root = mkdtempSync(join(tmpdir(), "parity-coverage-cli-"));
  try {
    mkdirSync(join(root, "snap/api"), { recursive: true });
    writeFileSync(join(root, "snap/api/agents.MEDA.json"), "[]");
    writeFileSync(join(root, "snap/api/budgets.MEDA.json"), '{\n  "limit": 5\n}');
    writeFileSync(join(root, "snap/manifest.json"), JSON.stringify({ files: [{ path: "api/agents.MEDA.json" }, { path: "api/budgets.MEDA.json" }] }));
    writeFileSync(join(root, "ledger.yaml"), "[]\n");
    writeFileSync(join(root, "uncited.yaml"), "[]\n");
    const args = [SCRIPT, "--snapshot", join(root, "snap"), "--ledger", join(root, "ledger.yaml"), "--uncited", join(root, "uncited.yaml")];
    const text = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(text.status, 1);
    assert.match(text.stdout + text.stderr, /api\/budgets\.MEDA\.json/);
    const json = spawnSync(process.execPath, [...args, "--json"], { encoding: "utf8" });
    assert.equal(json.status, 1);
    const out = JSON.parse(json.stdout);
    assert.equal(out.ok, false);
    assert.equal(out.files[0].path, "api/budgets.MEDA.json");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
