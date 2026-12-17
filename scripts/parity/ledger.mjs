#!/usr/bin/env node
// Validates parity/ledger.yaml. A row names its source text, its home in the product and its check.
// The source and hash checks need the local snapshot. Without it, they are skipped with a printed note.
// Run: node scripts/parity/ledger.mjs. Print the hash of a range: node scripts/parity/ledger.mjs hash <source> <a-b>.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const AREAS = ["craft", "youtube", "linkedin", "technical", "director", "harness", "tools"];
export const KINDS = ["method", "rule", "routine", "tool", "harness", "channel"];
export const STATUSES = ["open", "shipped", "onboarding", "dropped"];
export const MAX_RANGE_LINES = 12;

/** sha256 of the text with each run of whitespace made one space, and the ends trimmed. */
export function hashText(text) {
  return createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex");
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** True when `number` is in `text` as a whole token. "40" is not in "140", "40.5" or "1.40". */
export function hasNumber(text, number) {
  const n = escapeRe(String(number));
  return new RegExp(`(?<![A-Za-z0-9_])(?<!\\d[.,])${n}(?![A-Za-z0-9_])(?![.,]\\d)`).test(text);
}

function headingOf(line) {
  const m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
  return m ? { level: m[1].length, text: m[2] } : null;
}

/** The lines of a heading section: the heading line at `start`, up to the next heading of the same or higher level. */
export function sectionOf(lines, heading) {
  let fence = false;
  let found = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
    if (fence) continue;
    const h = headingOf(lines[i]);
    if (!h) continue;
    if (found) {
      if (h.level <= found.level) return { ...found, end: i };
    } else if (h.text === heading) {
      found = { start: i, level: h.level };
    }
  }
  return found ? { ...found, end: lines.length } : null;
}

/** Parses "a-b" or "a" into a 0-based [a, b]. Returns null when the text is not a range. */
export function parseLines(hint) {
  const m = String(hint ?? "").match(/^(\d+)(?:-(\d+))?$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return a >= 1 && b >= a ? [a - 1, b - 1] : null;
}

/**
 * Finds the range of `lines` whose text has `hash`, inside [from, to).
 * Tries the `lines` hint first, then each range up to `maxLen` lines, then the whole span.
 */
function findRange(lines, hash, from, to, maxLen, hint) {
  const h = parseLines(hint);
  if (h && h[0] >= from && h[1] < to && hashText(lines.slice(h[0], h[1] + 1).join("\n")) === hash) return h;
  for (let i = from; i < to; i += 1) {
    let text = "";
    for (let j = i; j < Math.min(to, i + maxLen); j += 1) {
      text = j === i ? lines[j] : `${text}\n${lines[j]}`;
      if (hashText(text) === hash) return [i, j];
    }
  }
  if (to > from && hashText(lines.slice(from, to).join("\n")) === hash) return [from, to - 1];
  return null;
}

/**
 * Finds the range of a row in the lines of its source, by hash, with `lines` as a hint.
 * Returns { range: [a, b] (0-based) or null, textLines, shortSection, missingHeading }.
 */
export function locateRow(lines, row) {
  let from = 0;
  let to = lines.length;
  if (row.heading) {
    const s = sectionOf(lines, row.heading);
    if (!s) return { range: null, missingHeading: true };
    from = s.start;
    to = s.end;
  }
  // A short section can be cited whole. Its size is its lines that hold text, without the heading line.
  const bodyStart = row.heading ? from + 1 : from;
  const textLines = lines.slice(bodyStart, to).filter((l) => l.trim() !== "").length;
  const shortSection = textLines <= MAX_RANGE_LINES;
  const range = findRange(lines, row.hash, from, to, shortSection ? to - from : MAX_RANGE_LINES, row.lines);
  return { range, textLines, shortSection, missingHeading: false };
}

function checkSource(row, snapshotDir, manifestPaths, errors) {
  const where = `row ${row.id}`;
  if (!row.source) return errors.push(`${where}: has no source`);
  if (!manifestPaths.has(row.source)) return errors.push(`${where}: source ${row.source} is not in manifest.json`);
  const file = join(snapshotDir, row.source);
  if (!existsSync(file)) return errors.push(`${where}: source ${row.source} is in manifest.json but not on disk`);
  if (!row.hash) return errors.push(`${where}: has no hash`);
  const lines = readFileSync(file, "utf8").split("\n");
  const { range, textLines, shortSection, missingHeading } = locateRow(lines, row);
  if (missingHeading) return errors.push(`${where}: heading "${row.heading}" is not a heading in ${row.source}`);
  if (!range) {
    const scope = row.heading ? `the section "${row.heading}" of ${row.source}` : row.source;
    return errors.push(`${where}: no text in ${scope} has the hash ${String(row.hash).slice(0, 12)}`);
  }
  const length = range[1] - range[0] + 1;
  if (length > MAX_RANGE_LINES && !shortSection) {
    errors.push(`${where}: the cited range is ${length} lines (${range[0] + 1}-${range[1] + 1}). The limit is ${MAX_RANGE_LINES}, and the section has ${textLines} lines of text.`);
  }
}

/** The runner for a check file: node:test for scripts, and the package test runner for TypeScript. */
function runnerFor(root, check) {
  if (/\.(mjs|cjs|js)$/.test(check)) return { cmd: process.execPath, args: (id) => ["--test", "--test-reporter=tap", `--test-name-pattern=${escapeRe(id)}`, check], cwd: root, kind: "node" };
  let dir = dirname(join(root, check));
  while (dir.startsWith(root) && !existsSync(join(dir, "package.json"))) dir = dirname(dir);
  const pkg = existsSync(join(dir, "package.json")) ? JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) : {};
  const rel = relative(dir, join(root, check));
  const jest = /\bjest\b/.test(pkg.scripts?.test ?? "");
  return jest
    ? { cmd: "npx", args: (id) => ["jest", rel, "-t", escapeRe(id)], cwd: dir, kind: "jest" }
    : { cmd: "npx", args: (id) => ["vitest", "run", rel, "-t", escapeRe(id)], cwd: dir, kind: "vitest" };
}

/** Runs the tests of `check` whose names contain `id`. It passes when at least one test ran and none failed. */
export function runCheck(root, check, id) {
  const runner = runnerFor(root, check);
  // A check started from inside node --test must not report to the parent test runner.
  const env = { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(runner.cmd, runner.args(id), { cwd: runner.cwd, encoding: "utf8", timeout: 600_000, env });
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  let passed = 0;
  if (runner.kind === "node") passed = Number(out.match(/^# pass (\d+)/m)?.[1] ?? 0);
  else if (runner.kind === "vitest") passed = Number(out.match(/Tests\s+.*?(\d+) passed/)?.[1] ?? 0);
  else passed = Number(out.match(/Tests:.*?(\d+) passed/)?.[1] ?? 0);
  return { ok: r.status === 0 && passed > 0, status: r.status, passed, output: out };
}

function checkShipped(row, root, errors, runChecks) {
  const where = `row ${row.id}`;
  if (!row.target) {
    errors.push(`${where}: is shipped but has no target`);
  } else {
    const file = join(root, row.target);
    if (!existsSync(file)) {
      errors.push(`${where}: target ${row.target} does not exist`);
    } else {
      const lines = readFileSync(file, "utf8").split("\n");
      let text = lines.join("\n");
      let scope = row.target;
      if (row.targetHeading) {
        const s = sectionOf(lines, row.targetHeading);
        if (!s) errors.push(`${where}: targetHeading "${row.targetHeading}" is not a heading in ${row.target}`);
        else {
          text = lines.slice(s.start, s.end).join("\n");
          scope = `the section "${row.targetHeading}" of ${row.target}`;
        }
      }
      for (const n of row.numbers ?? []) if (!hasNumber(text, n)) errors.push(`${where}: number ${n} is not in ${scope}`);
    }
  }
  if (!row.check) return errors.push(`${where}: is shipped but has no check`);
  const checkFile = join(root, row.check);
  if (!existsSync(checkFile)) return errors.push(`${where}: check ${row.check} does not exist`);
  const named = new RegExp(`\\b(?:test|it|describe)(?:\\.[a-z]+)?\\s*\\(\\s*(["'\`])[^"'\`\\n]*${escapeRe(row.id)}`);
  if (!named.test(readFileSync(checkFile, "utf8"))) return errors.push(`${where}: check ${row.check} holds no test whose name contains ${row.id}`);
  if (!runChecks) return;
  const r = runCheck(root, row.check, row.id);
  if (!r.ok) errors.push(`${where}: check ${row.check} failed (exit ${r.status}, ${r.passed} passed)`);
}

/** Validates the ledger. Returns the errors and the notes. It does not print. */
export function validateLedger({ root = ROOT, ledgerPath, uncitedPath, snapshotDir, runChecks = true } = {}) {
  const errors = [];
  const notes = [];
  ledgerPath ??= join(root, "parity", "ledger.yaml");
  uncitedPath ??= join(root, "parity", "uncited.yaml");
  snapshotDir ??= join(root, "docs", "superpowers", "parity", "snapshot");

  let rows;
  try {
    rows = parse(readFileSync(ledgerPath, "utf8")) ?? [];
  } catch (err) {
    return { errors: [`${relative(root, ledgerPath)}: ${err.message}`], notes, rows: [] };
  }
  if (!Array.isArray(rows)) return { errors: [`${relative(root, ledgerPath)}: is not a list`], notes, rows: [] };
  if (existsSync(uncitedPath)) {
    try {
      const uncited = parse(readFileSync(uncitedPath, "utf8")) ?? [];
      if (!Array.isArray(uncited)) errors.push(`${relative(root, uncitedPath)}: is not a list`);
    } catch (err) {
      errors.push(`${relative(root, uncitedPath)}: ${err.message}`);
    }
  }

  const manifestFile = join(snapshotDir, "manifest.json");
  const haveSnapshot = existsSync(manifestFile);
  let manifestPaths = new Set();
  if (haveSnapshot) manifestPaths = new Set((JSON.parse(readFileSync(manifestFile, "utf8")).files ?? []).map((f) => f.path));
  else notes.push(`The snapshot ${relative(root, snapshotDir)} is absent. The source and hash checks are skipped.`);

  const seen = new Set();
  for (const [i, row] of rows.entries()) {
    if (!row || typeof row !== "object" || !row.id) {
      errors.push(`row ${i + 1}: has no id`);
      continue;
    }
    const where = `row ${row.id}`;
    if (seen.has(row.id)) errors.push(`${where}: the id repeats`);
    seen.add(row.id);
    if (!AREAS.includes(row.area)) errors.push(`${where}: area "${row.area}" is not one of ${AREAS.join(", ")}`);
    if (!KINDS.includes(row.kind)) errors.push(`${where}: kind "${row.kind}" is not one of ${KINDS.join(", ")}`);
    if (!STATUSES.includes(row.status)) errors.push(`${where}: status "${row.status}" is not one of ${STATUSES.join(", ")}`);
    if (row.wholeFile !== undefined && typeof row.wholeFile !== "boolean") errors.push(`${where}: wholeFile "${row.wholeFile}" is not true or false`);
    if (row.kind === "channel" && row.status === "shipped") errors.push(`${where}: a channel row cannot be shipped`);
    if ((row.status === "dropped" || row.status === "onboarding") && !String(row.reason ?? "").trim()) errors.push(`${where}: is ${row.status} and has no reason`);
    if (row.status === "dropped" && !String(row.approvedBy ?? "").trim()) errors.push(`${where}: is dropped and has no approvedBy`);
    if (haveSnapshot) checkSource(row, snapshotDir, manifestPaths, errors);
    if (row.status === "shipped" && row.kind !== "channel") checkShipped(row, root, errors, runChecks);
  }
  return { errors, notes, rows };
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const snapshotDir = opt("--snapshot") ? resolve(opt("--snapshot")) : undefined;
  if (args[0] === "hash") {
    const dir = snapshotDir ?? join(ROOT, "docs", "superpowers", "parity", "snapshot");
    const range = parseLines(args[2]);
    if (!args[1] || !range) {
      console.error("usage: ledger.mjs hash <source> <a-b>");
      process.exit(2);
    }
    const lines = readFileSync(join(dir, args[1]), "utf8").split("\n");
    console.log(hashText(lines.slice(range[0], range[1] + 1).join("\n")));
    return;
  }
  const ledgerPath = opt("--ledger") ? resolve(opt("--ledger")) : undefined;
  const { errors, notes, rows } = validateLedger({ ledgerPath, snapshotDir, runChecks: !args.includes("--no-run") });
  for (const n of notes) console.log(`note: ${n}`);
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r?.status === s).length]));
  console.log(`ledger: ${rows.length} rows (${STATUSES.map((s) => `${byStatus[s]} ${s}`).join(", ")})`);
  for (const e of errors) console.error(`error: ${e}`);
  if (errors.length > 0) {
    console.error(`${errors.length} errors`);
    process.exitCode = 1;
    return;
  }
  console.log("ledger: ok");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
