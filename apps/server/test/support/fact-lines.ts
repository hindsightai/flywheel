import { expect } from "vitest";

/** 1 line of a description that the server wrote: a fact, a list item, or a line of quoted text. */
export const FACT_LINE = /^(- [^:\n]+: \S.*|- [^:\n]+:| {2}- \S.*| {2}>( .*)?)$/;

/** Every line is a fact line, and the last fact is the skill with the method. */
export function expectFactLines(description: string, skill: string): void {
  const lines = description.split("\n");
  for (const line of lines) expect(line, line).toMatch(FACT_LINE);
  expect(lines.at(-1)).toBe(`- Skill: ${skill}`);
}
