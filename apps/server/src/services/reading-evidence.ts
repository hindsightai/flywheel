import { composioSlugsOf } from "./connection-reach";

/**
 * What a tool call read, and the check that an agent's reading came from it.
 *
 * The server sees every tool result before the agent does. It keeps two things from a succeeded call: the names
 * the call went through, and the numbers in the result. The text of the result is never kept. When the agent then
 * records a reading, the fact store asks whether a recent call through the measure's source returned that number.
 */
export interface ReadingEvidence {
  from: string[];
  numbers: number[];
}

/** Enough for a report of many rows. A result with more numbers keeps the first ones. */
const MAX_NUMBERS = 2000;
const MAX_DEPTH = 16;

/** A string that holds JSON, parsed. An aggregator often returns its tool's answer as JSON inside a text block. */
function jsonIn(value: string): { parsed: unknown } | undefined {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return { parsed: JSON.parse(trimmed) as unknown };
  } catch {
    return undefined;
  }
}

/** Every finite number in a result, at any depth, also inside strings that hold JSON. */
export function numbersIn(result: unknown): number[] {
  const numbers: number[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (numbers.length >= MAX_NUMBERS || depth > MAX_DEPTH) return;
    if (typeof value === "number") {
      if (Number.isFinite(value)) numbers.push(value);
      return;
    }
    if (typeof value === "string") {
      const json = jsonIn(value);
      if (json) visit(json.parsed, depth + 1);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (value !== null && typeof value === "object") for (const item of Object.values(value)) visit(item, depth + 1);
  };
  visit(result, 0);
  return numbers;
}

/**
 * The evidence one succeeded call leaves. Null when its result holds no number.
 *
 * `from` holds the connection's name, the tool's name, and for an aggregator the inner tools its arguments name.
 */
export function evidenceOf(input: { toolName: string; connectionName: string | null; args: unknown; result: unknown }): ReadingEvidence | null {
  const numbers = numbersIn(input.result);
  if (numbers.length === 0) return null;
  const from = new Set<string>([input.toolName]);
  if (input.connectionName) from.add(input.connectionName);
  for (const slug of composioSlugsOf(input.args).slugs) from.add(slug);
  return { from: [...from], numbers };
}

/** Letters and digits only, in lower case: "Search Console" and "GOOGLE_SEARCH_CONSOLE_QUERY" then compare. */
const squash = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/gu, "");

/** The decimal places a value is written with. 7.79 has 2. */
function placesOf(value: number): number {
  const text = String(value);
  if (text.includes("e")) return 0;
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

/**
 * Whether this evidence proves the reading.
 *
 * The call went through the source the measure names: a name in `from` holds the source's name. And the result
 * held the value, at the precision the agent wrote it: 7.79 matches 7.7898, and 594 matches 594.
 */
export function proves(evidence: ReadingEvidence, source: string, value: number): boolean {
  return provingNames(evidence, source, value).length > 0;
}

/** The names of the call that hold the source's name, when the result held the value. Empty when it proves nothing. */
export function provingNames(evidence: ReadingEvidence, source: string, value: number): string[] {
  const name = squash(source);
  if (name === "") return [];
  const half = 0.5 * 10 ** -placesOf(value);
  if (!evidence.numbers.some((number) => Math.abs(number - value) <= half + Number.EPSILON * Math.abs(value))) return [];
  return evidence.from.filter((from) => squash(from).includes(name));
}
