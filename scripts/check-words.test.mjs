import { test } from "node:test";
import assert from "node:assert/strict";
import { findBannedInSource, findBannedWords } from "./check-words.mjs";

test("flags company in a string a person reads", () => {
  const hits = findBannedWords({ shell: { createCompany: "Create company" } });
  assert.deepEqual(hits, [{ path: "shell.createCompany", word: "company", text: "Create company" }]);
});

test("ignores a placeholder, which is a variable name and not a word", () => {
  assert.deepEqual(findBannedWords({ nav: { back: "Back to {company}" } }), []);
});

test("flags the words the product is removing", () => {
  const hits = findBannedWords({ a: { b: "Your Chief of Staff runs on it", c: "An objective", d: "A workstream" } });
  assert.deepEqual(hits.map((h) => h.word), ["Chief of Staff", "objective", "workstream"]);
});

test("is case-insensitive and matches whole words only", () => {
  assert.equal(findBannedWords({ a: "Companies" }).length, 1);
  assert.equal(findBannedWords({ a: "accompany" }).length, 0);
});

test("flags a banned word inside a plural branch", () => {
  const hits = findBannedWords({ a: "{count, plural, =0 {no company yet} one {# company} other {# companies}}" });
  assert.deepEqual(hits.map((h) => h.word), ["company"]);
});

test("ignores a placeholder inside a plural branch", () => {
  const hits = findBannedWords({ a: "{n, plural, one {{company} has 1 agent} other {{company} has # agents}}" });
  assert.deepEqual(hits, []);
});

test("flags case and catalogue as whole words, and passes lowercase", () => {
  const hits = findBannedWords({ a: "All cases", b: "File a case", c: "Browse the catalogue", d: "Lowercase, dashes", e: "Showcase" });
  assert.deepEqual(hits.map((h) => h.word), ["case", "case", "catalogue"]);
});

test("flags guardrail, which is a rule in every text a person reads", () => {
  const hits = findBannedWords({ a: "A standard guardrail, {date}.", b: "{count, plural, one {1 standard guardrail} other {# standard guardrails}}", c: "Every team starts with this rule." });
  assert.deepEqual(hits.map((h) => h.path), ["a", "b"]);
});

test("flags a banned word in a catalog string a person reads, with its line", () => {
  const source = [
    "export const X = {",
    '  key: "company-facts",',
    '  title: "What this company says",',
    "  detail: 'Ask the person',",
    "  instruction: `Write what the company never says`,",
    '  purpose: "Hold the cards.",',
    "};",
  ].join("\n");
  const hits = findBannedInSource(source);
  assert.deepEqual(hits.map((h) => [h.line, h.field, h.word]), [[3, "title", "company"], [5, "instruction", "company"]]);
});

test("reads only the fields a person reads in a catalog entry", () => {
  assert.deepEqual(findBannedInSource('key: "company", label: "A company"'), []);
});
