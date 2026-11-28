import { buildRunPrompt } from "../../../src/runtime/prompt";
import { kinds } from "./fixtures";

/** The documents of 1 function on the live system on 27 November: 21 documents, 321,251 characters. */
const DOCUMENTS = 21;
const TOTAL_CHARS = 321_251;
const ANSWERS_CHARS = 2_374;

describe("the size of the prompt", () => {
  it("a task in a function with 21 documents of 321,251 characters gets a prompt under 40,000 characters, with 21 document lines", () => {
    const each = Math.floor((TOTAL_CHARS - ANSWERS_CHARS) / (DOCUMENTS - 1));
    const others = Array.from({ length: DOCUMENTS - 1 }, (_one, index) => ({
      id: `doc-${index + 1}`,
      key: `document-${index + 1}`,
      title: `Document ${index + 1}`,
      chars: index === 0 ? TOTAL_CHARS - ANSWERS_CHARS - each * (DOCUMENTS - 2) : each,
      changedOn: "2026-11-20",
      note: "A note of the last change. ".repeat(10),
    }));
    const answers = { id: "doc-21", key: "answers", title: "What the person told the team", chars: ANSWERS_CHARS, changedOn: "2026-11-18", note: null };
    const functionDocuments = [...others, answers];
    expect(functionDocuments.reduce((sum, one) => sum + one.chars, 0)).toBe(TOTAL_CHARS);
    const { prompt } = buildRunPrompt({ ...kinds["stage-task-middle"]!, documents: [{ key: answers.key, title: answers.title, body: "a".repeat(ANSWERS_CHARS) }], functionDocuments });
    expect(prompt.split("\n").filter((line) => line.startsWith("- Document: "))).toHaveLength(DOCUMENTS);
    expect(prompt).toContain("a".repeat(ANSWERS_CHARS));
    expect(prompt.length).toBeLessThan(40_000);
  });
});
