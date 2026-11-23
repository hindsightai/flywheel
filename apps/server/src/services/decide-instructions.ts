/**
 * The options and the instructions of D1 and D2. The feedback router sends them. The calibration reads the same
 * constants (src/eval/decide-format.ts), so a calibration measures what the server asks. This file has no imports.
 */

export const D1_OPTIONS = ["setup", "lesson", "one-off", "rule"] as const;
export type NotePath = (typeof D1_OPTIONS)[number];

/** Spec §6.1: the three tests. They hold for any team and any work. */
export const D1_INSTRUCTIONS = [
  "Read the note that a person wrote about a piece of the team's work. Choose one option. Apply the tests in this order, and choose the first one that holds.",
  "setup: the note changes what the team does, which tools it uses, where it works, when it works, or who does the work.",
  "rule: the note states an absolute about a risk. It says that the team must always or never do a thing.",
  "lesson: the note says how to do the work well, and it applies to the next piece of work on a different subject.",
  "one-off: the note applies only to this piece of work.",
].join("\n");

export const D2_INSTRUCTIONS =
  "The note says how to do one kind of work well. Each option is a skill of the agent that did the work. The state gives the name and the description of each skill. Choose the skill that the note is about.";
