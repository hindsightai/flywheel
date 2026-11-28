/**
 * The options and the instructions of D1. The feedback router sends them. The calibration reads the same
 * constants (src/eval/decide-format.ts), so a calibration measures what the server asks. This file has no imports.
 */

export const D1_OPTIONS = ["setup", "one-off", "rule"] as const;
export type NotePath = (typeof D1_OPTIONS)[number];

/** The tests of D1. They hold for any team and any work. */
export const D1_INSTRUCTIONS = [
  "Read the note that a person wrote about a piece of the team's work. Choose one option. Apply the tests in this order, and choose the first one that holds.",
  "setup: the note changes what the team does, which tools it uses, where it works, when it works, or who does the work.",
  "rule: the note says how the team must do the work, and it applies to the next piece of work too.",
  "one-off: the note applies only to this piece of work.",
].join("\n");
