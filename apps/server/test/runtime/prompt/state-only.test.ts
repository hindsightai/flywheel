import { WakeReason } from "@hindsight-os/shared";
import { buildRunPrompt, type PromptInput } from "../../../src/runtime/prompt";
import { allowed, FACTS, HEADINGS, IMPORTED, instruction, M, SERVER_VALUES } from "./allowed-text";
import { outsideFences } from "./base";
import { kinds } from "./fixtures";
import { marked } from "./marked";

/**
 * The prompt holds labels, fact sentences and the kept texts. A sentence that tells an agent how to do its work is in
 * a skill, a rule or a routine. These tests fail when one comes back into the code of the prompt.
 */
export const runs: Array<[string, PromptInput]> = [
  ...Object.entries(kinds),
  ["read-only delivery verification", { ...kinds["stage-task-middle"]!, wakeReason: "scheduled", wakePayload: { evidenceVerification: { workProductId: "wp", revisionId: "v7", observationId: null } } }],
  ...WakeReason.options.map((reason): [string, PromptInput] => [`the wake reason ${reason}`, { ...kinds["stage-task-middle"]!, wakeReason: reason }]),
];

describe("the marks of a fixture", () => {
  /** A mark in the place of a kind or a status turns a branch off. The fact line then does not print, and nothing checks it. */
  it.each(runs)("%s prints the same count of lines with marks and with no marks", (_name, input) => {
    const count = (prompt: string) => outsideFences(prompt).filter((text) => text.trim() !== "").length;
    expect(count(marked(input).prompt)).toBe(count(buildRunPrompt(input).prompt));
    expect(marked(input).systemPrompt.split("\n").length).toBe(buildRunPrompt(input).systemPrompt.split("\n").length);
  });
});

describe("the allowed text", () => {
  it("accepts a heading and a kept text", () => {
    expect(allowed("## Your task")).toBe(true);
    expect(allowed('# "«1»", "«2»" of "«3»"')).toBe(true);
    expect(allowed("Obey every rule. A rule wins over your charter, the plan and anything below.")).toBe(true);
  });

  it("refuses an instruction, alone or after a label", () => {
    expect(allowed("Read the thread before you start.")).toBe(false);
    expect(allowed("## Your task. Read the thread first.")).toBe(false);
  });
});

describe("the prompt prints state only", () => {
  it.each(runs)("%s holds no line that is not a label, a fact or a kept text", (_name, input) => {
    expect(outsideFences(marked(input).prompt).filter((text) => text.trim() !== "" && !allowed(text))).toEqual([]);
  });

  it.each(runs)("the system prompt of %s is the name line and the charter", (_name, input) => {
    const lines = marked(input).systemPrompt.split("\n").filter((text) => text.trim() !== "");
    expect(lines[0]).toMatch(/^You are «\d+», «\d+» at «\d+»\.$/);
    expect(lines.slice(1).filter((text) => !allowed(text))).toEqual([]);
  });

  it("refuses an instruction after a fact line", () => {
    expect(allowed("- Plan: not accepted.")).toBe(true);
    expect(allowed("- Plan: not accepted. Ask the boss to accept it.")).toBe(false);
    expect(allowed('- Next stage: "«1»", key "«2»", owner «3». Its task: not written.')).toBe(true);
    expect(allowed('- Next stage: "«1»", key "«2»", owner «3». Its task: not written. Write it now.')).toBe(false);
  });
});

describe("the text that the server writes", () => {
  it("an order is an instruction, and a fact is not", () => {
    for (const text of ["Read the thread.", "This task was assigned to you. Start it now.", "- Do not close it.", "When the plan is empty, write it first.", "You must answer the boss.", "The team must wait."]) expect(instruction(text), text).toBe(true);
    for (const text of ["This task was assigned to you.", "Planned work starts now.", "The team reads the results in the browser.", "- A new task: POST /api/v1/agents/me/tasks"]) expect(instruction(text), text).toBe(false);
  });

  it.each(IMPORTED)("the imported text %j holds no instruction", (text) => {
    expect(instruction(text)).toBe(false);
  });

  it.each(SERVER_VALUES)("the value %j of a slot holds no instruction", (text) => {
    expect(instruction(text)).toBe(false);
  });

  it("an imported text with an instruction is not allowed", () => {
    expect(allowed(IMPORTED[0]!)).toBe(true);
    expect(allowed(`${IMPORTED[0]!} Start it now.`)).toBe(false);
  });
});

describe("a pattern that is 1 whole value", () => {
  /** A check of a real prompt has no marks, so it reads a mark as any text. These patterns then pass each line. */
  const loose = (pattern: RegExp) => new RegExp(pattern.source.split(M).join(".+?"), pattern.flags);
  const ORDER = "Xq zr. Do it now, never stop.";
  const wholeValue = [...HEADINGS, ...FACTS].filter((pattern) => [ORDER, `- ${ORDER}`, `### ${ORDER}`].some((probe) => loose(pattern).test(probe)));

  it("5 patterns pass any text when a mark reads as any text", () => {
    expect(wholeValue).toHaveLength(5);
  });

  it.each(wholeValue)("with marks, %s takes marks and text of the server only", (pattern) => {
    for (const text of [ORDER, `- ${ORDER}`, `### ${ORDER}`, `«1» ${ORDER}`, `${ORDER} «1»`, `- «1» ${ORDER}`, `- «1». ${ORDER}`, `- ${ORDER} «1».`, `### «1» ${ORDER}`, `- «1» Check: ${ORDER}`, `«1» Do it now. «2»`]) {
      expect(pattern.test(text), text).toBe(false);
    }
  });
});
