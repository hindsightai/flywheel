import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import { CATALOG } from "../src/catalog";

/**
 * One word for one thing: the human who owns the organization is "the boss", in each shared skill and in each tool
 * description. "The person" was the earlier word, and an agent copied it into text that the boss reads.
 *
 * A line may still hold "person" or "people" when the word means another human. Each such phrase is on the list
 * below, with its file. A phrase that is no longer in its file fails the test, so the list stays exact.
 */
const SKILLS = fileURLToPath(new URL("../../skills-catalog/skills", import.meta.url));

const OTHER_MEANING: Record<string, readonly string[]> = {
  "answering-a-chat-message/SKILL.md": ["you answer the people the channel's rules say you answer", "The channel is where people talk"],
  "asking-the-person-to-answer-or-approve/SKILL.md": ["ask 2 people the same question"],
  "asking-the-person-to-connect-a-tool/SKILL.md": ["other people can read"],
  "hiring-an-agent/SKILL.md": ["a person who is not technical"],
  "memory-protocol/SKILL.md": ["the person who asked"],
  "researching-before-the-plan/SKILL.md": ["People who do this kind of work well"],
  "splitting-work-into-tasks/SKILL.md": ["different people will do different parts"],
  "working-in-a-browser/SKILL.md": ["a person's sign-in to a site", "open the site as that person"],
  "writing-for-a-reader/SKILL.md": ["Make a person, an agent or a program the subject", "a person who reads only this text", "a person who knows nothing of the work of the team", "this person cannot understand", "most people miss something"],
  "writing-the-first-plan/SKILL.md": ["a person outside the team would count", "the people that the work is for"],
};

const EARLIER_WORD = /\b(persons?|people)\b/i;
/** A slug, a tool name or a parameter name is an identifier. It keeps its letters, so the check leaves it out. */
const IDENTIFIER = /[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)+/g;

const filesOf = (dir: string, under = ""): string[] =>
  readdirSync(join(dir, under), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesOf(dir, join(under, entry.name)) : [join(under, entry.name)]));

/** Each line of the text that holds the earlier word, after the phrases with another meaning are taken out. */
function linesWithTheEarlierWord(text: string, allowed: readonly string[]): { lines: string[]; unused: string[] } {
  let rest = text;
  const unused: string[] = [];
  for (const phrase of allowed) {
    if (!rest.includes(phrase)) unused.push(phrase);
    rest = rest.split(phrase).join("");
  }
  return { lines: rest.split("\n").filter((line) => EARLIER_WORD.test(line.replace(IDENTIFIER, ""))), unused };
}

describe("the boss is the one word for the human who owns the organization", () => {
  it("holds in each shared skill and in each tool description", () => {
    const found: string[] = [];
    for (const file of filesOf(SKILLS).sort()) {
      if (!/\.(md|txt|json|ya?ml)$/.test(file)) continue;
      const { lines, unused } = linesWithTheEarlierWord(readFileSync(join(SKILLS, file), "utf8"), OTHER_MEANING[file] ?? []);
      found.push(...lines.map((line) => `${file}: ${line}`), ...unused.map((phrase) => `${file}: the list gives a phrase that the file does not hold: ${phrase}`));
    }
    for (const file of Object.keys(OTHER_MEANING)) if (!filesOf(SKILLS).includes(file)) found.push(`${file}: the list gives a file that is not a shared skill`);
    for (const tool of CATALOG) {
      const texts = [tool.title, tool.description, ...Object.values(tool.input).map((schema) => (schema as z.ZodType).description ?? "")];
      found.push(...linesWithTheEarlierWord(texts.join("\n"), []).lines.map((line) => `${tool.name}: ${line}`));
    }
    expect(found).toEqual([]);
  });

  it("finds the earlier word, and leaves an identifier and a listed phrase", () => {
    expect(linesWithTheEarlierWord("Ask the person.\nAsk the boss.", []).lines).toEqual(["Ask the person."]);
    expect(linesWithTheEarlierWord("A person approves.\nPeople read it.", []).lines).toEqual(["A person approves.", "People read it."]);
    expect(linesWithTheEarlierWord("Set needsPerson. Call list_notes_of_the_person. Follow asking-the-person-to-connect-a-tool.", []).lines).toEqual([]);
    expect(linesWithTheEarlierWord("Explain it for a person who is not technical.", ["a person who is not technical"])).toEqual({ lines: [], unused: [] });
    expect(linesWithTheEarlierWord("Explain it.", ["a person who is not technical"]).unused).toEqual(["a person who is not technical"]);
  });
});

/**
 * Nothing in the product is called a guardrail. The page is Rules, and a rule that every team starts with is a rule.
 * The word stays in identifiers. It is in no skill that ships and in no tool description.
 */
describe("the word guardrail is in no text that an agent reads", () => {
  const SHIPPED = [SKILLS, fileURLToPath(new URL("../../skills-catalog/solutions", import.meta.url))];
  const WORD = /\bguardrails?\b/i;
  const linesWithTheWord = (text: string) => text.split("\n").filter((line) => WORD.test(line.replace(IDENTIFIER, "")));

  it("holds in each skill that ships and in each tool description", () => {
    const found: string[] = [];
    for (const dir of SHIPPED) {
      for (const file of filesOf(dir).sort()) {
        if (!/\.(md|txt|json|ya?ml)$/.test(file)) continue;
        found.push(...linesWithTheWord(readFileSync(join(dir, file), "utf8")).map((line) => `${file}: ${line}`));
      }
    }
    for (const tool of CATALOG) {
      const texts = [tool.title, tool.description, ...Object.values(tool.input).map((schema) => (schema as z.ZodType).description ?? "")];
      found.push(...linesWithTheWord(texts.join("\n")).map((line) => `${tool.name}: ${line}`));
    }
    expect(found).toEqual([]);
  });

  it("finds the word, and leaves an identifier", () => {
    expect(linesWithTheWord("The standard guardrails hold it.\nA rule holds it.")).toEqual(["The standard guardrails hold it."]);
    expect(linesWithTheWord("Read STANDARD_GUARDRAILS in guardrail-rules.")).toEqual([]);
  });
});
