import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRunPrompt } from "../../../src/runtime/prompt";
import { kinds, wakeSentences } from "./fixtures";

/**
 * The whole prompt of each kind of run, stored as a file. A reader opens 1 file and sees what an agent gets.
 *
 * A stored file changes only on purpose: run the test with `UPDATE_GOLDEN=1`, then read the diff. A file that is
 * missing fails the test, so a new fixture cannot pass with nothing to compare.
 */
const dir = join(import.meta.dirname, "golden");
const update = process.env.UPDATE_GOLDEN === "1";

function stored(name: string, text: string): void {
  const path = join(dir, `${name}.txt`);
  if (update) writeFileSync(path, text);
  expect(existsSync(path), `No stored file ${name}.txt. Run the test with UPDATE_GOLDEN=1, then read the new file.`).toBe(true);
  expect(text).toBe(readFileSync(path, "utf8"));
}

describe("the prompt of each kind of run", () => {
  for (const [name, input] of Object.entries(kinds)) {
    it(`${name} is the stored prompt`, () => {
      const built = buildRunPrompt(input);
      stored(name, [`=== system prompt`, built.systemPrompt, `=== prompt`, built.prompt, `=== held`, built.held.join("\n"), `=== metrics`, JSON.stringify(built.metrics)].join("\n"));
    });
  }

  it("the sentence of each wake reason is the stored sentence", () => {
    stored("wake-sentences", wakeSentences());
  });

  it("each stored file belongs to a fixture", () => {
    const names = [...Object.keys(kinds), "wake-sentences"].map((name) => `${name}.txt`).sort();
    expect(readdirSync(dir).sort()).toEqual(names);
  });
});
