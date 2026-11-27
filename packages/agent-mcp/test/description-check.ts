import type { z } from "zod";
import { CATALOG } from "../src/catalog";

/**
 * A tool description says what 1 call does, what each argument is, and what the server does.
 * A sentence that tells the agent how or when to work is in a skill. `orderIn` finds such a sentence by its form.
 */

/** Each key, enum value and literal of a schema, at every depth. An argument sentence must give 1 of them. */
export function tokensOf(schema: z.ZodType, into = new Set<string>()): Set<string> {
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> & { type: string } } })._zod.def;
  if (def.type === "object") {
    for (const [key, value] of Object.entries(def.shape as Record<string, z.ZodType>)) {
      into.add(key);
      tokensOf(value, into);
    }
  } else if (def.type === "enum") for (const value of Object.values(def.entries as Record<string, unknown>)) into.add(String(value));
  else if (def.type === "literal") for (const value of def.values as unknown[]) into.add(String(value));
  else if (def.type === "array") tokensOf(def.element as z.ZodType, into);
  else if (["optional", "nullable", "default", "readonly", "nonoptional"].includes(def.type)) tokensOf(def.innerType as z.ZodType, into);
  else if (def.type === "union") for (const option of def.options as z.ZodType[]) tokensOf(option, into);
  else if (def.type === "tuple") for (const item of def.items as z.ZodType[]) tokensOf(item, into);
  else if (def.type === "record") tokensOf(def.valueType as z.ZodType, into);
  return into;
}

/** A sentence that starts with 1 of these says what an argument is. It must give an argument of the tool. */
export const ARGUMENT_VERBS = ["Give", "Omit", "Leave", "Set", "Send"];

/** A clause that starts with 1 of these tells the agent to do something. */
export const ORDER_VERBS = [
  "Add", "Always", "Answer", "Ask", "Attach", "Call", "Cancel", "Change", "Check", "Choose", "Clear", "Close", "Create", "Decide", "Delegate", "Delete", "Do",
  "Explain", "File", "Find", "Fix", "Follow", "Go", "Hand", "Hire", "Keep", "Look", "Make", "Mark", "Move", "Name", "Never", "Open", "Pass", "Pick", "Post",
  "Propose", "Put", "Read", "Record", "Remove", "Resume", "Retry", "Revise", "Run", "Say", "Search", "Start", "Stop", "Take", "Tell", "Try", "Use", "Wait", "Write",
];

const TOOLS = new Set(CATALOG.map((tool) => tool.name));
/** The 1 form of a sentence that gives the tool of a related job. */
const POINTER = /^To [^.:;]+, use ([a-z_]+)\.$/;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const opens = (words: readonly string[], clause: string) => words.some((word) => new RegExp(`^${word}\\s+[^\\s,]`, "i").test(clause));

export const sentencesOf = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+(?=[A-Z"`(]|\d)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");

/**
 * Why a sentence is an order, or null. `tokens` are the arguments of the tool. `first` is true for the sentence that
 * says what the call does: its first clause may start with a verb.
 */
export function orderIn(sentence: string, tokens: ReadonlySet<string>, first: boolean): string | null {
  const pointer = POINTER.exec(sentence);
  if (pointer) return TOOLS.has(pointer[1]!) ? null : `it points at ${pointer[1]}, which is no tool`;
  if (/\bbefore you\b/i.test(sentence)) return 'it says "before you"';
  const gives = [...tokens].some((token) => new RegExp(`(^|[^A-Za-z0-9_])${escaped(token)}([^A-Za-z0-9_]|$)`).test(sentence));
  const cut = sentence.split(/[:;]\s+|,\s+(?:and\s+)?then\s+|\s+\(/).map((clause) => clause.replace(/^(?:then|and then|or|and)\s+/i, "").trim());
  // "If the task waits, find it" gives its order after the comma. So a clause that starts with "If" or "When" is cut again.
  const clauses = cut.flatMap((clause) => (/^(?:if|when)\s/i.test(clause) ? clause.split(/,\s+(?:and\s+)?/) : [clause]));
  for (const [index, clause] of clauses.entries()) {
    if (/^(?:do not|never|don't)\s/i.test(clause)) return `a clause starts with an order: ${clause}`;
    if (index === 0 && first) continue;
    if (opens(ARGUMENT_VERBS, clause)) {
      if (!gives) return `a clause gives no argument of the tool: ${clause}`;
      continue;
    }
    if (opens(ORDER_VERBS, clause)) return `a clause starts with an order: ${clause}`;
  }
  return null;
}
