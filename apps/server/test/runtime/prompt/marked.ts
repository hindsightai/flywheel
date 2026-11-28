import { buildRunPrompt, type PromptInput } from "../../../src/runtime/prompt";
import { kinds } from "./fixtures";

/**
 * The keys whose value the prompt code reads as a kind. `mark` leaves them as they are, because a mark there would
 * change which lines the server prints. Each key has its reason.
 */
const AS_IS = new Set([
  "wakeReason", // chooses the wake sentence
  "status", // a task status, and the status of an answer, a goal's pace, a hypothesis or a held call
  "kind", // the kind of an answer, of what done does, of a rate, and of who stopped the work
  "effect", // hold or allow
  "source", // who made a rule
  "act", // the server holds some acts and not the others
  "through", // how a connection is reached
  "kinds", // the kinds of a tool: `findKind` gives each one its phrase
  "unit", // percent prints a sign
  "ended", // stopped or refused
  "cause", // the code of a stop, which the server writes
  "effectState", // failed
  "warnings", // each warning of a goal has its sentence in code
  "held", // fingerprints
  "left", // why an attached document does not print
]);

/** A line of a value that the prompt code reads by its form: a heading mark, or a fence. The mark keeps the form. */
const FORM = /^( {0,3}#{1,6} +)?(.*)$/;

/**
 * The fixture with each value that a person, an agent or a tool wrote replaced by marks. 1 line of a value becomes 1
 * mark, so the prompt has the same count of lines. The same line has the same mark, so an answer still finds the
 * option it chose by its id. A heading keeps its heading mark, and a fence line stays, because the code reads both.
 */
export function mark(input: PromptInput): PromptInput {
  const marks = new Map<string, string>();
  const one = (line: string): string => {
    if (line.trim() === "" || /^ {0,3}(`{3,}|~{3,})/.test(line)) return line;
    const [, heading = "", rest = ""] = FORM.exec(line) ?? [];
    if (!marks.has(rest)) marks.set(rest, `«${marks.size + 1}»`);
    return `${heading}${marks.get(rest)}`;
  };
  const walk = (value: unknown, key: string): unknown => {
    // `tools` as a string chooses the harness. `tools` as a list holds the tools of a connection, and their names are values.
    if (AS_IS.has(key) || (key === "tools" && typeof value === "string")) return value;
    if (typeof value === "string") return value.split("\n").map(one).join("\n");
    if (Array.isArray(value)) return value.map((item) => walk(item, key));
    if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    return value;
  };
  return walk(input, "") as PromptInput;
}

/** The prompt of a run with marks. A resumed session holds fingerprints of the marked values, from a first marked prompt. */
export const marked = (input: PromptInput) => {
  const first = mark({ ...input, held: undefined });
  return buildRunPrompt(input.held ? { ...first, held: buildRunPrompt(mark({ ...kinds["stage-task-middle"]!, held: undefined })).held } : first);
};
