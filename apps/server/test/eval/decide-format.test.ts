import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { D1_INSTRUCTIONS, D2_INSTRUCTIONS } from "../../src/services/feedback-router";
import { calibrationTable, DEFAULT_INSTRUCTIONS, lowestPassingStep, parseLabeledSet } from "../../src/eval/decide-format";

const line = (value: Record<string, unknown>) => JSON.stringify(value);
const d1 = { decision: "d1", state: "A comment.", options: ["setup", "lesson", "one-off", "rule"], label: "lesson" };

describe("the labeled set of the decision model", () => {
  it("reads each case with its line number, skips blank lines, and gives D1 its instructions", () => {
    const cases = parseLabeledSet([line(d1), "", line({ ...d1, label: "rule", instructions: "Own words." })].join("\n"));
    expect(cases).toHaveLength(2);
    expect(cases[0]).toMatchObject({ line: 1, label: "lesson", instructions: DEFAULT_INSTRUCTIONS.d1 });
    expect(cases[1]).toMatchObject({ line: 3, label: "rule", instructions: "Own words." });
  });

  it("gives D1 and D2 the instructions that the feedback router sends", () => {
    expect(DEFAULT_INSTRUCTIONS.d1).toBe(D1_INSTRUCTIONS);
    expect(DEFAULT_INSTRUCTIONS.d2).toBe(D2_INSTRUCTIONS);
  });

  it("names the line of a bad case", () => {
    expect(() => parseLabeledSet([line(d1), "{ not json"].join("\n"))).toThrow(/^Line 2: /);
    expect(() => parseLabeledSet([line(d1), line(d1), line({ ...d1, decision: "d9" })].join("\n"))).toThrow(/^Line 3: decision/);
    expect(() => parseLabeledSet(line({ ...d1, state: "" }))).toThrow(/^Line 1: state/);
  });

  it("refuses a label that is not one of the options", () => {
    expect(() => parseLabeledSet([line(d1), line({ ...d1, label: "other" })].join("\n"))).toThrow('Line 2: the label "other" is not one of the options.');
  });

  it("refuses a yes or no case with other options, and a case of a decision with no default instructions that gives none", () => {
    expect(() => parseLabeledSet(line({ decision: "d3", state: "x", options: ["true", "false"], label: "true", instructions: "x" }))).toThrow(/yes or no/);
    expect(() => parseLabeledSet(line({ decision: "d3", state: "x", options: ["yes", "no"], label: "yes" }))).toThrow(/no default instructions/);
  });

  it("reads the sample set in git", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "..", "eval", "decide-calibration", "fixtures", "sample.jsonl"), "utf8");
    const cases = parseLabeledSet(text);
    expect(cases).toHaveLength(10);
    expect(new Set(cases.map((c) => c.decision))).toEqual(new Set(["d1", "d2"]));
  });
});

describe("the calibration table", () => {
  it("gives the accuracy at or above each step and the share that goes to the person", () => {
    const answers = [
      { confidence: 0.99, correct: true },
      { confidence: 0.97, correct: true },
      { confidence: 0.9, correct: true },
      { confidence: 0.82, correct: false },
      { confidence: 0.5, correct: false },
      { confidence: null, correct: false },
    ];
    const rows = calibrationTable(answers);
    expect(rows).toHaveLength(21);
    expect(rows[0]).toEqual({ step: 0, decided: 5, accuracy: 3 / 5, askedShare: 1 / 6 });
    const at = (step: number) => rows.find((row) => row.step === step)!;
    expect(at(0.85)).toEqual({ step: 0.85, decided: 3, accuracy: 1, askedShare: 3 / 6 });
    expect(at(1)).toEqual({ step: 1, decided: 0, accuracy: null, askedShare: 1 });
    expect(lowestPassingStep(rows)).toBe(0.85);
  });

  it("finds no step when no accuracy reaches the target", () => {
    expect(lowestPassingStep(calibrationTable([{ confidence: 0.9, correct: false }]))).toBeNull();
  });
});
