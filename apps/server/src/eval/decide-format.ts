/**
 * Task A3: the labeled set of the decision model, and the numbers a calibration prints from it.
 *
 * The set is JSONL. One line is one case: `{ "decision", "state", "options", "label" }`, and an optional
 * `instructions`. A case with no instructions uses the instructions of its decision below. The runner is
 * `eval/decide-calibration/run.ts`. This file has no I/O, so a unit test reads it.
 */
import { z } from "zod";

export const DECISIONS = ["d1", "d2", "d3", "d4", "d5"] as const;
export type CalibratedDecision = (typeof DECISIONS)[number];

/** The step of the confidence table. */
export const STEP = 0.05;
/** Spec §10: a threshold is the lowest step where the accuracy at or above it is at least this. */
export const TARGET_ACCURACY = 0.95;

/**
 * The instructions of a case that gives none. Each test holds for any team. Spec §6.1 gives the tests of D1.
 * Task C1 sends the same text, so a calibration measures what the server asks.
 */
export const DEFAULT_INSTRUCTIONS: Partial<Record<CalibratedDecision, string>> = {
  d1: [
    "Pick the kind of this comment of the person.",
    "setup: it changes what the team does, with which tools, where, when, or who does it.",
    "rule: it states an absolute about a risk.",
    "lesson: it still applies to the next work product on a different topic.",
    "one-off: it applies only to this work product.",
  ].join("\n"),
  d2: "Pick the skill that this lesson is about. Each option is the name and the description of one skill of the agent that made the work product.",
};

const Case = z.object({
  decision: z.enum(DECISIONS),
  state: z.string().min(1),
  instructions: z.string().min(1).optional(),
  options: z.array(z.string().min(1)).min(2),
  label: z.string().min(1),
});
export type LabeledCase = z.infer<typeof Case> & { line: number; instructions: string };

const YES_NO_DECISIONS = new Set<CalibratedDecision>(["d3", "d5"]);

/** The cases of a JSONL text. A bad line throws an error that names its line number. Blank lines are skipped. */
export function parseLabeledSet(text: string): LabeledCase[] {
  const cases: LabeledCase[] = [];
  for (const [index, raw] of text.split("\n").entries()) {
    const line = index + 1;
    if (raw.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error(`Line ${line}: it is not JSON.`);
    }
    const parsed = Case.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new Error(`Line ${line}: ${issue.path.join(".") || "the case"}: ${issue.message}`);
    }
    const c = parsed.data;
    if (new Set(c.options).size !== c.options.length) throw new Error(`Line ${line}: an option is there twice.`);
    if (!c.options.includes(c.label)) throw new Error(`Line ${line}: the label "${c.label}" is not one of the options.`);
    if (YES_NO_DECISIONS.has(c.decision) && (c.options.length !== 2 || !c.options.includes("yes") || !c.options.includes("no"))) {
      throw new Error(`Line ${line}: ${c.decision} is a yes or no decision, so its options are "yes" and "no".`);
    }
    const instructions = c.instructions ?? DEFAULT_INSTRUCTIONS[c.decision];
    if (instructions === undefined) throw new Error(`Line ${line}: ${c.decision} has no default instructions, so the case must give them.`);
    cases.push({ ...c, instructions, line });
  }
  return cases;
}

/** One answer of the model to one case. A null confidence is an answer the model did not give. */
export interface ScoredAnswer {
  confidence: number | null;
  correct: boolean;
}

/** One row of the table: the answers at or above `step`, and the share that would go to the person. */
export interface CalibrationRow {
  step: number;
  /** The answers at or above the step. */
  decided: number;
  /** Their accuracy. Null when no answer is at or above the step. */
  accuracy: number | null;
  /** The share of all answers below the step, so the person gets them. An unreachable answer counts here. */
  askedShare: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** The table of a calibration, in steps of 0.05 from 0 to 1. */
export function calibrationTable(answers: ScoredAnswer[]): CalibrationRow[] {
  const rows: CalibrationRow[] = [];
  for (let i = 0; i <= Math.round(1 / STEP); i++) {
    const step = round(i * STEP);
    const above = answers.filter((a) => a.confidence !== null && a.confidence >= step);
    const correct = above.filter((a) => a.correct).length;
    rows.push({ step, decided: above.length, accuracy: above.length === 0 ? null : correct / above.length, askedShare: answers.length === 0 ? 0 : (answers.length - above.length) / answers.length });
  }
  return rows;
}

/** The lowest step whose accuracy is at least the target. Null when no step reaches it. */
export function lowestPassingStep(rows: CalibrationRow[], target = TARGET_ACCURACY): number | null {
  return rows.find((row) => row.accuracy !== null && row.accuracy >= target)?.step ?? null;
}
