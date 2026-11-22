import type { HindsightBanks } from "@hindsight-os/hindsight-client";

/** Plan Part C, Task C2: what the distiller reads about one note of the person. */
export interface DistillInput {
  /** The name of the person who wrote the note. */
  speaker: string;
  /** What the note is on, such as a task or a version of a work product. */
  subject: string;
  note: string;
  /** The part of the work the note is about. Null when the server knows none. */
  excerpt: string | null;
  stages: ReadonlyArray<{ key: string }>;
  roles: ReadonlyArray<{ key: string }>;
  /** The active rules of the team. The key is the id of the first row of the chain. */
  active: ReadonlyArray<{ key: string; text: string }>;
}

/** The answer of the distiller, as the schema below gives it. */
export interface DistillAnswer {
  isRule: boolean;
  rule: string;
  repeats: string[];
  replaces: string[];
  stage: string | null;
  role: string | null;
  check: string | null;
}

/**
 * The plan's cost section: each reflect of the distill and the sweep uses `budget: "low"` and this many tokens. With
 * no budget, Hindsight runs a long tool loop, and the reflect passes the client's 30-second limit on a full bank.
 */
export const REFLECT_MAX_TOKENS = 1200;

/** The property types Hindsight accepts in a response schema. A list of types, such as `["string", "null"]`, gets HTTP 500. */
export const HINDSIGHT_SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object"]);

/** An empty string means null. `readAnswer` reads it so, because Hindsight accepts no `null` type. */
export const DISTILL_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["isRule", "rule", "repeats", "replaces", "stage", "role", "check"],
  properties: {
    isRule: { type: "boolean", description: "false when the note asks for one fix to one item and gives nothing for future work" },
    rule: { type: "string" },
    repeats: { type: "array", items: { type: "string" }, description: "ids of rules the note says again" },
    replaces: { type: "array", items: { type: "string" }, description: "ids of rules the note changes or reverses" },
    stage: { type: "string", description: "one of the stage keys, or an empty string for every stage" },
    role: { type: "string", description: "one of the role keys, or an empty string for every role" },
    check: { type: "string", description: "a yes or no question a reviewer can answer to see if work follows the rule, or an empty string" },
  },
};

/** All the context goes in the query, because Hindsight deprecated the `context` field. */
export function distillQuery(input: DistillInput): string {
  const { speaker, subject, note, excerpt, stages, roles, active } = input;
  return [
    "Read the person's note below. State the general rule it gives for future work, in one sentence a worker can follow.",
    "Do not name the one item the note is about, unless the rule applies only to it.",
    "Then compare the rule with the numbered rules of the team.",
    `The note, by ${speaker}, on ${subject}:`,
    note,
    excerpt ? `The part the note is about: ${excerpt}` : "",
    `The stages of this team: ${stages.map((s) => s.key).join(", ")}. The roles: ${roles.map((r) => r.key).join(", ")}.`,
    "The rules of the team now:",
    ...active.map((r) => `[${r.key}] ${r.text}`),
  ]
    .filter(Boolean)
    .join("\n");
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const textOrNull = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** Reads the structured answer. Throws when it has no `isRule`, or when a rule has no text. */
export function readAnswer(structured: unknown): DistillAnswer {
  if (!structured || typeof structured !== "object") throw new Error("The distiller gave no structured answer.");
  const raw = structured as Record<string, unknown>;
  if (typeof raw.isRule !== "boolean") throw new Error("The distiller answer has no isRule.");
  const rule = typeof raw.rule === "string" ? raw.rule.trim() : "";
  if (raw.isRule && !rule) throw new Error("The distiller answer gives a rule with no text.");
  return { isRule: raw.isRule, rule, repeats: strings(raw.repeats), replaces: strings(raw.replaces), stage: textOrNull(raw.stage), role: textOrNull(raw.role), check: textOrNull(raw.check) };
}

/** Reflects on the team's bank and reads the answer. Throws on a reflect error and on an answer it cannot read. */
export async function distill(hindsight: Pick<HindsightBanks, "reflect">, bankId: string, input: DistillInput): Promise<DistillAnswer> {
  const result = await hindsight.reflect(bankId, { query: distillQuery(input), responseSchema: DISTILL_SCHEMA, budget: "low", maxTokens: REFLECT_MAX_TOKENS });
  return readAnswer(result.structured);
}
