import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, outsideFences, sectionNamed } from "./base";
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
    const { prompt } = buildRunPrompt({ ...kinds["stage-task-middle"]!, documents: [{ key: answers.key, title: answers.title, body: "a".repeat(ANSWERS_CHARS), source: "answers" }], functionDocuments });
    expect(prompt.split("\n").filter((line) => line.startsWith("- Document: "))).toHaveLength(DOCUMENTS);
    expect(prompt).toContain("a".repeat(ANSWERS_CHARS));
    expect(prompt.length).toBeLessThan(40_000);
  });

  it("a task with 2 attached documents of 10,000 characters each gets both texts, and the function lists the other documents", () => {
    const [first, second] = ["b".repeat(10_000), "c".repeat(10_000)];
    const input = kinds["stage-task-middle"]!;
    const withNone = buildRunPrompt(input).prompt;
    const { prompt, metrics } = buildRunPrompt({
      ...input,
      documents: [...input.documents, { key: "first", title: "First", body: first, source: "attached", attachedBy: "Ada" }, { key: "second", title: "Second", body: second, source: "attached", attachedBy: "Ada" }],
    });
    expect(prompt).toContain(first);
    expect(prompt).toContain(second);
    expect(prompt.indexOf(first)).toBeLessThan(prompt.indexOf(second));
    expect(sectionNamed(prompt, "## Your business function")).toBe(sectionNamed(withNone, "## Your business function"));
    expect(metrics.sections.Documents! - buildRunPrompt(input).metrics.sections.Documents!).toBeGreaterThan(20_000);
    expect(prompt.length).toBeLessThan(withNone.length + 20_200);
  });
});

describe("the size of each part of the prompt", () => {
  it("for each kind of run, the sections and the title lines add up to the characters of the prompt", () => {
    for (const [name, input] of Object.entries(kinds)) {
      const { prompt, metrics } = buildRunPrompt(input);
      const firstSection = prompt.search(/^## /m);
      const titleChars = firstSection === -1 ? prompt.length : firstSection;
      const sum = Object.values(metrics.sections).reduce((total, chars) => total + chars, 0);
      expect(sum + titleChars, name).toBe(metrics.chars);
      expect(metrics.chars, name).toBe(prompt.length);
    }
  });

  it("has 1 entry for each heading of 2 marks, in the order of the prompt", () => {
    for (const [name, input] of Object.entries(kinds)) {
      const { prompt, metrics } = buildRunPrompt(input);
      const headings = outsideFences(prompt).filter((line) => line.startsWith("## ")).map((line) => line.slice(3));
      expect(Object.keys(metrics.sections), name).toEqual(headings);
    }
  });

  it("gives each section the characters from its heading to the next heading", () => {
    const { prompt, metrics } = buildRunPrompt(base);
    expect(metrics.sections["Your task"]).toBe(sectionNamed(prompt, "## Your task").length + 1);
    expect(metrics.sections["Thread"]).toBe(sectionNamed(prompt, "## Thread").length + 1);
    // The last section has no line end after its last line.
    expect(metrics.sections["Documents"]).toBe(prompt.length - prompt.indexOf("## Documents"));
  });

  it("counts a heading inside the fence of a document in the section of the documents", () => {
    const plain = buildRunPrompt(base);
    const body = "# Script v1\n## Thread\n## A heading of the writer";
    const withHeadings = buildRunPrompt({ ...base, documents: [{ key: "script", title: "Script", body, source: "task" }] });
    expect(Object.keys(withHeadings.metrics.sections)).toEqual(Object.keys(plain.metrics.sections));
    expect(withHeadings.metrics.sections["Documents"]).toBe(plain.metrics.sections["Documents"]! + body.length - "# Script v1".length);
    expect(withHeadings.metrics.sections["Thread"]).toBe(plain.metrics.sections["Thread"]);
  });

  it("has only the section of the wake for the smallest prompt", () => {
    const { prompt, metrics } = buildRunPrompt(kinds.bare!);
    expect(metrics.sections).toEqual({ "Why you run": prompt.length - prompt.indexOf("## Why you run") });
  });
});
