#!/usr/bin/env node
// One word for one thing. The organization is an organization, in every string a person reads.
// Also the words the product removed: nothing new may bring them back.
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const BANNED = [
  { word: "company", re: /\b(compan(?:y|ies))\b/i },
  { word: "Chief of Staff", re: /\bchief of staff\b/i },
  { word: "objective", re: /\bobjectives?\b/i },
  { word: "key result", re: /\bkey results?\b/i },
  { word: "workstream", re: /\bworkstreams?\b/i },
  { word: "org proposal", re: /\borg proposals?\b/i },
  { word: "assumption", re: /\bassumptions?\b/i },
  // A work item has one name. "Lowercase" and "showcase" pass: the match is on whole words.
  { word: "case", re: /\bcases?\b/i },
  { word: "catalogue", re: /\bcatalogues?\b/i },
  // Nothing in the product has this name. The page is Rules, and a rule that every team starts with is a rule.
  { word: "guardrail", re: /\bguardrails?\b/i },
];

/** Drops the ICU syntax and keeps the words a person reads.
 *  `{name}` goes. In `{n, plural, one {# item} other {# items}}` the branch text stays. */
export function withoutPlaceholders(text) {
  let out = "";
  let i = 0;
  const readBranch = () => {
    while (i < text.length && text[i] !== "}") {
      if (text[i] === "{") readArgument();
      else out += text[i++];
    }
    out += " ";
    i += 1;
  };
  const readArgument = () => {
    i += 1;
    while (i < text.length && text[i] !== "}") {
      if (text[i] === "{") { i += 1; readBranch(); } else i += 1;
    }
    i += 1;
  };
  while (i < text.length) {
    if (text[i] === "{") readArgument();
    else out += text[i++];
  }
  return out;
}

export function findBannedWords(messages, path = "") {
  const hits = [];
  for (const [key, value] of Object.entries(messages)) {
    const here = path ? `${path}.${key}` : key;
    if (typeof value === "string") {
      const text = withoutPlaceholders(value);
      for (const { word, re } of BANNED) {
        if (re.test(text)) hits.push({ path: here, word, text: value });
      }
    } else if (value && typeof value === "object") {
      hits.push(...findBannedWords(value, here));
    }
  }
  return hits;
}

/** The fields of a catalog entry whose text a person reads. */
const CATALOG_FIELDS = ["name", "title", "detail", "instruction", "act", "purpose", "oneLine"];
const CATALOG_STRING = new RegExp(`\\b(${CATALOG_FIELDS.join("|")})\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)`, "g");

/** Finds a banned word in the string literals of a catalog entry's readable fields. Each hit names its line. */
export function findBannedInSource(source) {
  const hits = [];
  for (const match of source.matchAll(CATALOG_STRING)) {
    const [, field, literal] = match;
    const text = literal.slice(1, -1);
    const line = source.slice(0, match.index).split("\n").length;
    for (const { word, re } of BANNED) {
      if (re.test(text)) hits.push({ line, field, word, text });
    }
  }
  return hits;
}

const CATALOG_DIR = "packages/shared/src/solutions";

const entry = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (import.meta.url === entry) {
  const file = "apps/web/src/messages/en.json";
  const lines = findBannedWords(JSON.parse(readFileSync(file, "utf8"))).map((h) => `${file} ${h.path} [${h.word}] ${JSON.stringify(h.text)}`);
  const entries = readdirSync(CATALOG_DIR).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
  for (const name of entries) {
    const path = `${CATALOG_DIR}/${name}`;
    for (const h of findBannedInSource(readFileSync(path, "utf8"))) lines.push(`${path}:${h.line} ${h.field} [${h.word}] ${JSON.stringify(h.text)}`);
  }
  if (lines.length === 0) {
    console.log(`words lint: ok (${file}, ${entries.length} files in ${CATALOG_DIR})`);
    process.exit(0);
  }
  for (const line of lines) console.error(line);
  console.error(`\nwords lint: ${lines.length} string(s). One word for one thing: organization, work item, agent. See CLAUDE.md.`);
  process.exit(1);
}
