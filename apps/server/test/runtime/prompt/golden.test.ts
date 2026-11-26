import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRunPrompt } from "../../../src/runtime/prompt";
import { kinds, reasons } from "./fixtures";

const golden = (name: string) => join(import.meta.dirname, "golden", `${name}.txt`);

/** Part A moves code and changes no word. Each stored file is the prompt before the move. */
describe("the prompt of each kind of run", () => {
  for (const [name, input] of Object.entries({ ...kinds, ...reasons })) {
    it(`${name} is the stored prompt`, async () => {
      const built = buildRunPrompt(input);
      const text = [`=== system prompt`, built.systemPrompt, `=== prompt`, built.prompt, `=== held`, built.held.join("\n"), `=== metrics`, JSON.stringify(built.metrics)].join("\n");
      await expect(text).toMatchFileSnapshot(golden(name));
    });
  }
});
