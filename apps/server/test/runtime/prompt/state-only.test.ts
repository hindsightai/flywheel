import { WakeReason } from "@hindsight-os/shared";
import { buildRunPrompt, type PromptInput } from "../../../src/runtime/prompt";
import { allowed } from "./allowed-text";
import { outsideFences } from "./base";
import { kinds } from "./fixtures";
import { mark } from "./marked";

/**
 * The prompt holds labels, fact sentences and the kept texts. A sentence that tells an agent how to do its work is in
 * a skill, a rule or a routine. These tests fail when one comes back into the code of the prompt.
 */
export const runs: Array<[string, PromptInput]> = [
  ...Object.entries(kinds),
  ...WakeReason.options.map((reason): [string, PromptInput] => [`the wake reason ${reason}`, { ...kinds["stage-task-middle"]!, wakeReason: reason }]),
];

/** The prompt of a run with marks. A resumed session holds fingerprints of the marked values, from a first marked prompt. */
export const marked = (input: PromptInput) => {
  const first = mark({ ...input, held: undefined });
  return buildRunPrompt(input.held ? { ...first, held: buildRunPrompt(mark({ ...kinds["stage-task-middle"]!, held: undefined })).held } : first);
};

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
    expect(allowed("Obey every rule. A rule wins over your charter, the organization's mission, the plan and anything below.")).toBe(true);
  });

  it("refuses an instruction, alone or after a label", () => {
    expect(allowed("Read the thread before you start.")).toBe(false);
    expect(allowed("## Your task. Read the thread first.")).toBe(false);
  });
});
