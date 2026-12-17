#!/usr/bin/env node
// Enforces DESIGN.md "Patterns to avoid" over apps/web/src and packages/ui/src.
import { readdirSync, readFileSync, statSync, realpathSync } from "node:fs";
import { join, basename } from "node:path";
import { pathToFileURL } from "node:url";

// Chart palette hexes are allowed because the color IS the data identity (DESIGN.md "Chart palette").
const CHART_PALETTE = new Set(["#2c82f5", "#10b981", "#8b5cf6", "#f59e0b", "#009296", "#ec4899", "#2b7fff", "#8e51ff", "#00bba7"]);

const PALETTE_NAMES = "(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)";

// Line-based regexes: a hex-looking fragment in a comment or href is a known false positive; mark the line token-lint-ignore.
const RULES = [
  { rule: "raw-hex", re: /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g, allow: (m) => CHART_PALETTE.has(m.toLowerCase()) },
  { rule: "font-bold", re: /\bfont-bold\b/g },
  { rule: "gray-border", re: /\bborder-gray-\d{2,3}\b/g },
  { rule: "palette-color", re: new RegExp(`\\b(?:bg|text|border|ring|fill|stroke|from|via|to)-${PALETTE_NAMES}-\\d{2,3}\\b`, "g") },
  { rule: "emoji", re: /\p{Extended_Pictographic}/gu },
  // P9 rule 6: cards are rounded-lg (12px) from the token, never an arbitrary 16px.
  { rule: "card-radius", re: /\brounded-\[16px\]/g },
  // P9 rule 7: the brand gradient belongs to identity and the one primary; the files that may paint it are listed.
  { rule: "brand-gradient", re: /\bbg-primary-gradient\b/g, allowFile: (file) => /(?:^|\/)(avatar|button|icon-button|announcement-banner)\.tsx$/.test(file) || /\/test\//.test(file) },
];

export function findViolations(file, source) {
  if (basename(file) === "tokens.css") return [];
  const out = [];
  const lines = source.split("\n");
  lines.forEach((line, i) => {
    if (line.includes("token-lint-ignore")) return;
    for (const r of RULES) {
      if (r.allowFile?.(file)) continue;
      for (const m of line.matchAll(r.re)) {
        if (r.allow?.(m[0])) continue;
        // "border-gray" is also matched by palette-color; report it once under its specific rule.
        if (r.rule === "palette-color" && /^border-gray-/.test(m[0])) continue;
        out.push({ file, line: i + 1, rule: r.rule, match: m[0] });
      }
    }
  });
  return out;
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) {
      if (name === "node_modules" || name === ".next" || name === "dist") continue;
      walk(p, acc);
    } else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      acc.push(p);
    }
  }
  return acc;
}

const entry = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (import.meta.url === entry) {
  const roots = ["apps/web/src", "packages/ui/src"].filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } });
  const violations = roots.flatMap((root) => walk(root).flatMap((f) => findViolations(f, readFileSync(f, "utf8"))));
  if (violations.length === 0) {
    console.log(`token lint: ok (${roots.join(", ")})`);
    process.exit(0);
  }
  for (const v of violations) console.error(`${v.file}:${v.line} [${v.rule}] ${v.match}`);
  console.error(`\ntoken lint: ${violations.length} violation(s). See DESIGN.md "Patterns to avoid". Use /* token-lint-ignore */ on a line only for a deliberate exception.`);
  process.exit(1);
}
