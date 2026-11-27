import { MISSION_MAX_CHARS } from "@hindsight-os/shared";

/** Fences user content with a backtick run longer than any inside it. */
export function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}\n${text}\n${ticks}`;
}

/**
 * True when the text has a line that is not a heading, an underline or blank.
 *
 * A plan or a mission with only empty headings tells the agent nothing.
 */
export function hasText(body: string): boolean {
  return body.split("\n").some((line) => line.trim().length > 0 && !/^ {0,3}#{1,6}(\s|$)/.test(line) && !/^ {0,3}(=+|-+)\s*$/.test(line));
}

/** The line that ends a mission the prompt had to cut. */
export const MISSION_CUT_NOTE = `(The prompt shows the first ${MISSION_MAX_CHARS.toLocaleString("en-US")} characters of the mission.)`;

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

/** One line of a record. A name or a text with a line break cannot open a section of its own. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * One lesson as one line of the prompt. The text is data. It must not open a block, so it cannot end the skill it
 * belongs to: a run of three backticks or tildes is escaped, and so is a heading or a quote mark at the start.
 */
export function lessonLine(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  const fenced = one.replace(/`{3,}|~{3,}/g, (run) => run.replace(/./g, (ch) => `\\${ch}`));
  return /^[#>]/.test(fenced) ? `\\${fenced}` : fenced;
}
