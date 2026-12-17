#!/usr/bin/env node
// Fails on live text of the media network that no ledger row and no uncited.yaml entry covers.
// It reads the local snapshot. Without it, the script prints a note and exits 0.
// Run: node scripts/parity/coverage.mjs [--ledger <path>]... [--uncited <path>]... [--snapshot <dir>] [--json]
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";
import { hashText, hasNumber, locateRow, parseLines } from "./ledger.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const MEDIA_ID = "146b895a-96d1-4eb7-8042-5709ac969235";
export const REASONS = ["heading", "blank", "front-matter", "issue-number", "secret-name", "identity"];
export const MAX_UNCITED_LINES = 5;
export const MAX_REPORTED = 20;

const TEXT_EXTS = new Set([".md", ".txt", ".yml", ".yaml", ".json", ".toml", ".service", ".lock", ".sql", ".conf"]);
const CODE_EXTS = new Set([".py", ".js", ".mjs", ".ts", ".sh", ".cjs"]);
export const MAX_SMALL_DATA_LINES = 500;

/** True when a line holds only brackets, braces, commas, colons and whitespace. The text rule does not count it. */
const isFiller = (line) => /^[\s[\]{},:]*$/.test(line);
const counts = (line) => !isFiller(line);

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** True when `text` names `name` as a whole token. "fact-sheet" is not in "fact-sheet-addendum". */
function names(text, name) {
  return new RegExp(`(?<![A-Za-z0-9_])${escapeRe(name)}(?![A-Za-z0-9_-])`).test(String(text ?? ""));
}

const rowNames = (row, name) => names(row.id, name) || names(row.note, name) || names(row.heading, name);

/** The unit of a document key. A topic suffix, a revision number or a review id is removed. */
export function documentUnit(key) {
  if (/^short-facts-/.test(key)) return "short-facts";
  if (/^artifact-review-/.test(key)) return "artifact-review";
  return key.replace(/-rev\d+$/, "");
}

/** Each key of a JSON text, with its key path (array indexes removed) and its 1-based line. */
export function jsonKeys(text) {
  const out = [];
  let i = 0;
  let line = 1;
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) {
      if (text[i] === "\n") line += 1;
      i += 1;
    }
  };
  const str = () => {
    const start = i;
    i += 1;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    i += 1;
    return JSON.parse(text.slice(start, i));
  };
  const value = (path) => {
    ws();
    const c = text[i];
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i += 1;
      ws();
      if (text[i] === close) return void (i += 1);
      while (i < text.length) {
        let p = path;
        if (c === "{") {
          ws();
          const at = line;
          const key = str();
          p = path ? `${path}.${key}` : key;
          out.push({ path: p, line: at });
          ws();
          i += 1;
        }
        value(p);
        ws();
        const next = text[i];
        i += 1;
        if (next !== ",") return;
      }
      return;
    }
    if (c === '"') return void str();
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i += 1;
  };
  value("");
  return out;
}

/** The kind of a file in scope: "text", "code", "api", "documents", or null when no rule counts it. */
export function kindOf(path, text, prefix) {
  if (path.startsWith("api/")) {
    if (path === `api/documents.${prefix}.json`) return "documents";
    return "api";
  }
  const ext = extname(path);
  const base = posix.basename(path);
  if (ext === ".cjs" && path.startsWith("text/host/")) return "text";
  if (base.endsWith(".example") || base === "Dockerfile" || base.startsWith("Dockerfile.")) return "text";
  if (TEXT_EXTS.has(ext)) return "text";
  if (CODE_EXTS.has(ext) || text.startsWith("#!") || path.split("/").includes("bin")) return "code";
  if (ext === "") return "text";
  return null;
}

/** True when the snapshot path belongs to the media network. */
export function inScope(path, agentIds, prefix) {
  const m = path.match(/^text\/agents\/([^/]+?)(?:\.md|\/.+)$/);
  if (m) return agentIds.has(m[1]);
  if (path.startsWith("text/skills/")) return !path.startsWith("text/skills/orgs/");
  if (/^text\/(tools|host|starter)\//.test(path)) return true;
  return new RegExp(`^api/[^/]+\\.${escapeRe(prefix)}\\.json$`).test(path);
}

/** The entry points of a code file or a package.json. Each has a name. */
export function entryPoints(path, text) {
  const out = [];
  if (posix.basename(path) === "package.json") {
    let pkg;
    try {
      pkg = JSON.parse(text);
    } catch {
      return out;
    }
    if (typeof pkg.bin === "string") out.push({ name: pkg.name ?? "bin", unit: `entry bin ${pkg.name ?? ""}`.trim() });
    else for (const k of Object.keys(pkg.bin ?? {})) out.push({ name: k, unit: `entry bin ${k}` });
    for (const k of Object.keys(pkg.scripts ?? {})) out.push({ name: k, unit: `entry script ${k}` });
    return out;
  }
  for (const m of text.matchAll(/add_parser\(\s*["']([^"']+)["']/g)) out.push({ name: m[1], unit: `entry ${m[1]}` });
  for (const m of text.matchAll(/\.command\(\s*["'`]([^\s"'`]+)/g)) out.push({ name: m[1], unit: `entry ${m[1]}` });
  if (/^if\s+__name__\s*==\s*["']__main__["']\s*:/m.test(text)) out.push({ name: "__main__", unit: "entry __main__" });
  // A file under bin/ or with a #! line is a command. It counts when the file has no other entry point.
  if (out.length === 0 && path.split("/").slice(0, -1).includes("bin")) out.push({ name: "bin", unit: "entry bin" });
  else if (out.length === 0 && text.startsWith("#!")) out.push({ name: "#!", unit: "entry #!" });
  const seen = new Set();
  return out.filter((e) => !seen.has(e.unit) && seen.add(e.unit));
}

/** The module-level numeric constants of a code file: NAME = <number>. */
export function constantsOf(path, text) {
  const js = /\.(m?js|cjs|ts)$/.test(path);
  const re = js
    ? /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*\w+)?\s*=\s*(-?\d[\d_]*(?:\.\d+)?)\s*;?\s*(?:\/\/.*)?$/
    : /^([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*\w+)?\s*=\s*(-?\d[\d_]*(?:\.\d+)?)\s*(?:#.*)?$/;
  const out = [];
  for (const [i, line] of text.split("\n").entries()) {
    const m = line.match(re);
    if (m) out.push({ name: m[1], value: m[2].replace(/_/g, ""), line: i + 1 });
  }
  return out;
}

/** The README.md files in the folder of `path` and its parents, up to the tool root. */
function readmesFor(path, readmes) {
  const parts = path.split("/").slice(0, -1);
  const rootDepth = Math.min(parts.length, 4);
  const out = [];
  for (let d = parts.length; d >= rootDepth; d -= 1) {
    const dir = parts.slice(0, d).join("/");
    for (const [p, text] of readmes) if (posix.dirname(p) === dir) out.push(text);
  }
  return out;
}

/** A threshold is a constant whose name, or whose number other than 0 and 1, a README of the tool names. */
function isThreshold(c, texts) {
  const abs = c.value.replace(/^-/, "");
  const numberCounts = !["0", "1"].includes(abs);
  return texts.some((t) => new RegExp(`\\b${escapeRe(c.name)}\\b`).test(t) || (numberCounts && (hasNumber(t, c.value) || hasNumber(t, abs))));
}

function readList(path, errors, root) {
  if (!existsSync(path)) return [];
  try {
    const list = parse(readFileSync(path, "utf8")) ?? [];
    if (Array.isArray(list)) return list.filter((r) => r && typeof r === "object");
    errors.push(`${relative(root, path)}: is not a list`);
  } catch (err) {
    errors.push(`${relative(root, path)}: ${err.message}`);
  }
  return [];
}

/** True when a line starts with #, or when its letters are all capitals and it has 3 letters or more. */
function isHeading(line) {
  if (/^\s*#/.test(line)) return true;
  const letters = line.match(/\p{L}/gu) ?? [];
  return letters.length >= 3 && letters.every((c) => /\p{Lu}/u.test(c));
}

/** The reason an uncited entry does not fit its lines, or null when it fits. */
function misfit(entry, lines, [a, b]) {
  const range = lines.slice(a, b + 1);
  const text = range.filter((l) => l.trim() !== "");
  switch (entry.reason) {
    case "blank":
      return range.every(isFiller) ? null : "a line holds more than brackets, braces, commas and colons";
    case "heading":
      return text.every(isHeading) ? null : "a line does not start with # and is not in capitals";
    case "secret-name":
      return text.every((l) => l.includes("<secret>")) ? null : "a line does not hold <secret>";
    case "issue-number":
      return text.every((l) => /\b[A-Z][A-Z0-9]*-\d+\b/.test(l)) ? null : "a line holds no identifier like MEDA-123";
    case "front-matter": {
      const end = lines[0]?.trim() === "---" ? lines.findIndex((l, i) => i > 0 && l.trim() === "---") : -1;
      return end > 0 && b <= end ? null : "a line is not inside the leading --- block";
    }
    default:
      return null;
  }
}

function group(lines, covered) {
  const out = [];
  let cur = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (!counts(lines[i])) continue;
    if (covered.has(i)) {
      cur = null;
      continue;
    }
    if (cur) {
      cur.b = i;
      cur.count += 1;
    } else {
      cur = { a: i, b: i, count: 1 };
      out.push(cur);
    }
  }
  return out.map(({ a, b, count }) => ({ lines: a === b ? `${a + 1}` : `${a + 1}-${b + 1}`, count }));
}

/** Computes the coverage of the media network. Returns the uncovered units per file. It does not print. */
export function coverage({ root = ROOT, ledgerPaths, uncitedPaths, snapshotDir } = {}) {
  const errors = [];
  const notes = [];
  ledgerPaths = ledgerPaths?.length ? ledgerPaths : [join(root, "parity", "ledger.yaml")];
  uncitedPaths = uncitedPaths?.length ? uncitedPaths : [join(root, "parity", "uncited.yaml")];
  snapshotDir ??= join(root, "docs", "superpowers", "parity", "snapshot");
  const empty = { ok: true, errors, notes, files: [], summary: {} };

  const manifestFile = join(snapshotDir, "manifest.json");
  if (!existsSync(manifestFile)) {
    notes.push(`The snapshot ${relative(root, snapshotDir)} is absent. Coverage is skipped.`);
    return empty;
  }
  const rows = ledgerPaths.flatMap((p) => readList(p, errors, root));
  const uncited = uncitedPaths.flatMap((p) => readList(p, errors, root));
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const prefix = (manifest.organizations ?? []).find((o) => o.id === MEDIA_ID)?.prefix ?? "MEDA";

  const read = (p) => {
    const f = join(snapshotDir, p);
    return existsSync(f) ? readFileSync(f, "utf8") : null;
  };
  let agentIds = new Set();
  try {
    agentIds = new Set((JSON.parse(read(`api/agents.${prefix}.json`) ?? "[]") ?? []).map((a) => a.id));
  } catch (err) {
    errors.push(`api/agents.${prefix}.json: ${err.message}`);
  }

  // Each file of the scope, with its text and its kind.
  const files = new Map();
  const skipped = {};
  for (const { path } of manifest.files ?? []) {
    if (!inScope(path, agentIds, prefix)) continue;
    const text = read(path);
    if (text === null || text.includes("\0")) continue;
    const kind = kindOf(path, text, prefix);
    if (!kind) {
      const ext = extname(path) || "(none)";
      skipped[ext] = (skipped[ext] ?? 0) + 1;
      continue;
    }
    files.set(path, { path, kind, text, lines: text.split("\n"), covered: new Set() });
  }

  // Code files with the same sha256 are byte copies. A row on one copy counts for each copy.
  const shaOf = new Map((manifest.files ?? []).map((f) => [f.path, f.sha256]));
  const copiesOf = (path) => {
    const sha = shaOf.get(path);
    if (!sha) return new Set([path]);
    return new Set([...files.values()].filter((f) => f.kind === "code" && shaOf.get(f.path) === sha).map((f) => f.path).concat(path));
  };

  // A wholeFile row covers each line of a json data file. A data file is under fixtures/, is index.json or is long.
  for (const row of rows) {
    if (row.wholeFile !== true) continue;
    const own = files.get(row.source);
    const source = String(row.source ?? "");
    const length = own ? own.lines.length - (own.lines.at(-1) === "" ? 1 : 0) : 0;
    const data = source.endsWith(".json") && (source.includes("/fixtures/") || posix.basename(source) === "index.json" || length > MAX_SMALL_DATA_LINES);
    if (!data) {
      errors.push(`row ${row.id}: wholeFile is valid only on a .json data file: under /fixtures/, named index.json, or over ${MAX_SMALL_DATA_LINES} lines`);
      continue;
    }
    if (own) for (let i = 0; i < own.lines.length; i += 1) own.covered.add(i);
  }

  // A row covers its own range, found by hash. Its hash also covers each run of the same lines in every other file.
  const byLength = new Map();
  for (const row of rows) {
    if (!row.hash) continue;
    let length = null;
    const own = files.get(row.source);
    if (own) {
      const { range } = locateRow(own.lines, row);
      if (range) {
        for (let i = range[0]; i <= range[1]; i += 1) own.covered.add(i);
        length = range[1] - range[0] + 1;
      }
    }
    if (length === null) {
      const hint = parseLines(row.lines);
      if (hint) length = hint[1] - hint[0] + 1;
    }
    if (length === null) continue;
    if (!byLength.has(length)) byLength.set(length, new Map());
    const sources = byLength.get(length);
    if (!sources.has(row.hash)) sources.set(row.hash, new Set());
    sources.get(row.hash).add(row.source);
  }
  for (const f of files.values()) {
    if (f.kind === "code") continue;
    for (const [length, hashes] of byLength) {
      for (let i = 0; i + length <= f.lines.length; i += 1) {
        const sources = hashes.get(hashText(f.lines.slice(i, i + length).join("\n")));
        if (!sources || [...sources].every((src) => src === f.path)) continue;
        for (let j = i; j < i + length; j += 1) f.covered.add(j);
      }
    }
  }

  // An uncited.yaml entry covers up to 5 lines when its reason fits them.
  for (const [n, entry] of uncited.entries()) {
    const where = `uncited ${n + 1} (${entry.source}:${entry.lines})`;
    const f = files.get(entry.source);
    if (!f) {
      errors.push(`${where}: the source ${entry.source} is not in the scope`);
      continue;
    }
    const range = parseLines(entry.lines);
    if (!range || range[1] >= f.lines.length) {
      errors.push(`${where}: the lines are not a range of the file`);
      continue;
    }
    const span = range[1] - range[0] + 1;
    if (span > MAX_UNCITED_LINES) {
      errors.push(`${where}: spans ${span} lines. The limit is ${MAX_UNCITED_LINES}.`);
      continue;
    }
    if (!REASONS.includes(entry.reason)) {
      errors.push(`${where}: reason "${entry.reason}" is not one of ${REASONS.join(", ")}`);
      continue;
    }
    if (entry.reason === "identity" && !/^(api|text\/host)\//.test(entry.source) && !entry.source.endsWith(".lock")) {
      errors.push(`${where}: the reason identity is only valid in api/ and text/host/ files and lock files`);
      continue;
    }
    const why = misfit(entry, f.lines, range);
    if (why) {
      errors.push(`${where}: the reason ${entry.reason} does not fit: ${why}`);
      continue;
    }
    for (let i = range[0]; i <= range[1]; i += 1) f.covered.add(i);
  }

  const readmes = [...files.values()].filter((f) => /^readme\.md$/i.test(posix.basename(f.path))).map((f) => [f.path, f.text]);
  const summary = { files: files.size, textLines: 0, uncoveredLines: 0, apiUnits: 0, uncoveredApiUnits: 0, documentUnits: 0, uncoveredDocumentUnits: 0, entryPoints: 0, uncoveredEntryPoints: 0, thresholds: 0, uncoveredThresholds: 0, notCounted: skipped };
  const report = [];
  const add = (f, uncovered) => {
    if (uncovered.length === 0) return;
    report.push({ path: f.path, rule: f.kind, total: uncovered.length, uncovered: uncovered.slice(0, MAX_REPORTED), more: Math.max(0, uncovered.length - MAX_REPORTED) });
  };

  for (const f of files.values()) {
    const uncovered = [];
    if (f.kind === "text") {
      const text = f.lines.filter(counts);
      const open = f.lines.filter((l, i) => counts(l) && !f.covered.has(i));
      summary.textLines += text.length;
      summary.uncoveredLines += open.length;
      uncovered.push(...group(f.lines, f.covered));
    }
    if (f.kind === "api") {
      const units = new Map();
      for (const k of jsonKeys(f.text)) {
        if (!units.has(k.path)) units.set(k.path, { first: k.line, covered: false });
        if (f.covered.has(k.line - 1)) units.get(k.path).covered = true;
      }
      summary.apiUnits += units.size;
      for (const [path, u] of units) if (!u.covered) uncovered.push({ unit: path, line: u.first });
      summary.uncoveredApiUnits += uncovered.length;
    }
    if (f.kind === "documents") {
      const units = new Set();
      let issues = [];
      try {
        issues = JSON.parse(f.text);
      } catch (err) {
        errors.push(`${f.path}: ${err.message}`);
      }
      for (const issue of Array.isArray(issues) ? issues : []) for (const d of issue.documents ?? []) if (d?.key) units.add(documentUnit(d.key));
      const mine = rows.filter((r) => r.source === f.path);
      summary.documentUnits += units.size;
      for (const u of [...units].sort()) if (!mine.some((r) => names(r.id, u) || names(r.note, u))) uncovered.push({ unit: `document ${u}` });
      summary.uncoveredDocumentUnits += uncovered.length;
    }
    const isPackage = posix.basename(f.path) === "package.json";
    if (f.kind === "code" || isPackage) {
      const copies = copiesOf(f.path);
      const tools = rows.filter((r) => r.kind === "tool" && copies.has(r.source));
      const entries = entryPoints(f.path, f.text);
      summary.entryPoints += entries.length;
      for (const e of entries) {
        if (tools.length > 0 && (entries.length === 1 || tools.some((r) => rowNames(r, e.name)))) continue;
        uncovered.push({ unit: e.unit });
        summary.uncoveredEntryPoints += 1;
      }
    }
    if (f.kind === "code") {
      const copies = copiesOf(f.path);
      const mine = rows.filter((r) => copies.has(r.source));
      const texts = readmesFor(f.path, readmes);
      for (const c of constantsOf(f.path, f.text)) {
        if (!isThreshold(c, texts)) continue;
        summary.thresholds += 1;
        if (mine.some((r) => (r.numbers ?? []).some((n) => String(n).replace(/_/g, "") === c.value))) continue;
        uncovered.push({ unit: `constant ${c.name} = ${c.value}`, line: c.line });
        summary.uncoveredThresholds += 1;
      }
    }
    add(f, uncovered);
  }
  report.sort((a, b) => a.path.localeCompare(b.path));
  return { ok: errors.length === 0 && report.length === 0, errors, notes, files: report, summary };
}

function main() {
  const args = process.argv.slice(2);
  const all = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [resolve(args[i + 1])] : []));
  const snapshotDir = all("--snapshot")[0];
  const result = coverage({ ledgerPaths: all("--ledger"), uncitedPaths: all("--uncited"), snapshotDir });
  if (args.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ok ? 0 : 1;
    return;
  }
  for (const n of result.notes) console.log(`note: ${n}`);
  for (const f of result.files) {
    console.log(`${f.path} (${f.rule}): ${f.total} uncovered`);
    for (const u of f.uncovered) console.log(`  ${u.lines ? `lines ${u.lines}` : u.line ? `${u.unit} (line ${u.line})` : u.unit}`);
    if (f.more > 0) console.log(`  and ${f.more} more`);
  }
  const s = result.summary;
  if (s.files !== undefined) {
    console.log(`coverage: ${s.files} files in scope, ${result.files.length} with gaps`);
    console.log(`  text lines: ${s.textLines - s.uncoveredLines} of ${s.textLines} covered`);
    console.log(`  api key paths: ${s.apiUnits - s.uncoveredApiUnits} of ${s.apiUnits} covered`);
    console.log(`  document keys: ${s.documentUnits - s.uncoveredDocumentUnits} of ${s.documentUnits} covered`);
    console.log(`  entry points: ${s.entryPoints - s.uncoveredEntryPoints} of ${s.entryPoints} covered`);
    console.log(`  thresholds: ${s.thresholds - s.uncoveredThresholds} of ${s.thresholds} covered`);
    const skipped = Object.entries(s.notCounted).map(([e, n]) => `${n} ${e}`).join(", ");
    if (skipped) console.log(`  not counted: ${skipped}`);
  }
  for (const e of result.errors) console.error(`error: ${e}`);
  if (!result.ok) {
    console.error(`coverage: fails (${result.errors.length} errors, ${result.files.length} files with gaps)`);
    process.exitCode = 1;
    return;
  }
  console.log("coverage: ok");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
