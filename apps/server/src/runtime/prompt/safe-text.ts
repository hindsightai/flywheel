import { CHARTER_MAX_CHARS, HOW_YOU_WORK, MISSION_MAX_CHARS } from "@hindsight-os/shared";
import { createHash } from "node:crypto";

/** One fingerprint per item. It changes when the item's text changes, so a changed skill or document goes again. */
export const fingerprint = (kind: string, ...parts: string[]): string => `${kind}:${createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 16)}`;

/** Fences user content with a backtick run longer than any inside it. */
export function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}\n${text}\n${ticks}`;
}

export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The agent's own charter, with the company's working rules as they read today.
 *
 * `composeCharter` baked `HOW_YOU_WORK` into the charter at hire and the row never changed again, so fixing a
 * rule fixed it only for companies created afterwards. A rule that told agents to wait for a person stopped
 * three companies, and after it was corrected every agent already hired went on waiting, because each carried
 * its own frozen copy. Rules are the company's, not the hire's.
 *
 * The agent-specific part above the rules is kept exactly as it is, including any edit the Boss made to it.
 */
export function withCurrentRules(charter: string): string {
  const own = charter.split(RULES_HEADING)[0] ?? charter;
  // The agent writes its own charter. So it gets the plan's safety: a limit, low headings and closed fences.
  return `${charterBody(own)}\n\n${HOW_YOU_WORK}`.trim();
}

/** The line that ends a charter the prompt had to cut. */
export const CHARTER_CUT_NOTE = "(The rest of the charter is cut. Shorten it.)";

/** The charter's body, made safe the same way as a plan. The title line stays, as a low heading. */
export function charterBody(body: string): string {
  return missionBody(body, { cutNote: CHARTER_CUT_NOTE, keepTitle: true, maxChars: CHARTER_MAX_CHARS });
}

/**
 * True when the text has a line that is not a heading, an underline or blank.
 *
 * A plan or a mission with only empty headings tells the agent nothing.
 */
export function hasText(body: string): boolean {
  return body.split("\n").some((line) => line.trim().length > 0 && !/^ {0,3}#{1,6}(\s|$)/.test(line) && !/^ {0,3}(=+|-+)\s*$/.test(line));
}

/** The heading `HOW_YOU_WORK` opens with; everything from it on is the shared rules, not this agent's own charter. */
const RULES_HEADING = "## How you work";

/** The line that ends a mission the prompt had to cut. */
export const MISSION_CUT_NOTE = "(The rest of the mission is cut. Shorten it.)";

/**
 * The body of a plan, a mission or a charter, made safe to sit unquoted inside the prompt.
 *
 * - A mission over the limit is cut at a line end, and a last line says so.
 * - The title line goes, because the section heading names it.
 * - Every other heading goes down two levels, so `## Our strategy now` becomes `#### Our strategy now`. No line
 *   of the mission opens a section of the prompt.
 * - A line of `=` or `-` under text makes that text a heading, so a blank line goes before it.
 * - A code fence the mission leaves open is closed at its end, so nothing after the mission is code.
 *   A line inside a fence is code, so it keeps its heading marks.
 */
export function missionBody(body: string, options: { cutNote?: string; keepTitle?: boolean; maxChars?: number } = {}): string {
  const maxChars = options.maxChars ?? MISSION_MAX_CHARS;
  let text = body.replace(/\r\n?/g, "\n");
  const cut = text.length > maxChars;
  if (cut) {
    text = text.slice(0, maxChars);
    const end = text.lastIndexOf("\n");
    if (end > 0) text = text.slice(0, end);
  }
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.trim().length > 0);
  if (!options.keepTitle && first >= 0 && /^ {0,3}#(\s|$)/.test(lines[first]!)) lines.splice(0, first + 1);
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
    if (fence) {
      // A fence closes on a line of the same mark, at least as long, with nothing after it.
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      out.push(line);
      continue;
    }
    if (mark && !(mark[0] === "`" && line.trim().slice(mark.length).includes("`"))) {
      fence = mark;
      out.push(line);
      continue;
    }
    const heading = /^ {0,3}(#{1,6})(\s.*|)$/.exec(line);
    if (heading) {
      out.push(`##${heading[1]}${heading[2]}`);
      continue;
    }
    if (/^ {0,3}(=+|-+)\s*$/.test(line) && out.length > 0 && out[out.length - 1]!.trim().length > 0) out.push("");
    out.push(line);
  }
  let result = out.join("\n").trim();
  if (fence) result = `${result}\n${fence}`;
  if (cut) result = `${result}\n\n${options.cutNote ?? MISSION_CUT_NOTE}`;
  return result;
}

/** Text that Hindsight wrote, whole and quoted as data. Its headings go down two levels. */
export function quotedWhole(content: string): string {
  return fence(missionBody(content, { keepTitle: true, maxChars: Math.max(content.length, 1) }));
}

/** Plan Part E, Task E2: "## Before you start". Hindsight wrote the brief from memory, so it is quoted as data. */
/** One line of a record. A name or a text with a line break cannot open a section of its own. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
