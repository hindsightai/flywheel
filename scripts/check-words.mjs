#!/usr/bin/env node
// One word for one thing. The organization is an organization, in every string a person reads.
// Also the words the product removed: nothing new may bring them back.
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const BANNED = [
  { word: "company", re: /\b(compan(?:y|ies))\b/gi },
  { word: "Chief of Staff", re: /\bchief of staff\b/gi },
  { word: "objective", re: /\bobjectives?\b/gi },
  { word: "key result", re: /\bkey results?\b/gi },
  { word: "workstream", re: /\bworkstreams?\b/gi },
  { word: "org proposal", re: /\borg proposals?\b/gi },
];

/** Placeholders are variable names: `{company}` is not a word anybody reads. */
const withoutPlaceholders = (text) => text.replace(/\{[^}]*\}/g, "");

export function findBannedWords(messages, path = "") {
  const hits = [];
  for (const [key, value] of Object.entries(messages)) {
    const here = path ? `${path}.${key}` : key;
    if (typeof value === "string") {
      const text = withoutPlaceholders(value);
      for (const { word, re } of BANNED) {
        re.lastIndex = 0;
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
