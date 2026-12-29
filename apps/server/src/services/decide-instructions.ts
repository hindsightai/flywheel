/**
 * The options and the instructions of D1. The feedback router sends them. The calibration reads the same
 * constants (src/eval/decide-format.ts), so a calibration measures what the server asks. This file has no imports.
 */

export const D1_OPTIONS = ["this-work", "general"] as const;
export type NoteSort = (typeof D1_OPTIONS)[number];

/** The tests of D1. They hold for any team and any work. */
export const D1_INSTRUCTIONS = [
  "Read the note that the boss wrote about a piece of the team's work. Choose one option.",
  "this-work: the note is only about this piece of work. A question about this piece of work is this-work. A test is this-work. A request to change, correct, do again or stop this piece of work is this-work. A request to make or do one thing is this-work, also when the thing is outside the plan of the team.",
  "general: the note says how the team works in general. It applies to the next piece of work too. It changes what the team does, how it does the work, which tools it uses, where it works, when it works, or who does the work.",
  "Acknowledgments and thanks alone are this-work. If the person explicitly asks to keep the note confidential, choose this-work so it stays with the recipient. Otherwise, when one part of the note is general, choose general.",
].join("\n");
