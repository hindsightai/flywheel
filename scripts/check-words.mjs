#!/usr/bin/env node
// One word for one thing. The organization is an organization, in every string a person reads.
// Also the words the product removed: nothing new may bring them back.
import { readFileSync, realpathSync } from "node:fs";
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

const entry = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (import.meta.url === entry) {
  const file = "apps/web/src/messages/en.json";
  const hits = findBannedWords(JSON.parse(readFileSync(file, "utf8")));
  if (hits.length === 0) {
    console.log(`words lint: ok (${file})`);
    process.exit(0);
  }
  for (const h of hits) console.error(`${file} ${h.path} [${h.word}] ${JSON.stringify(h.text)}`);
  console.error(`\nwords lint: ${hits.length} string(s). One word for one thing: organization, work item, agent. See CLAUDE.md.`);
  process.exit(1);
}
