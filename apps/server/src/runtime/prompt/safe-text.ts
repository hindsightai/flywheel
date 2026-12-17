/** Fences user content with a backtick run longer than any inside it. */
export function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}\n${text}\n${ticks}`;
}

/**
 * The code fence that is open after this line: its mark, or null. `open` is the fence that was open before the line.
 *
 * A fence opens on a line that starts with 3 or more backticks or tildes. It closes on a line of the same mark, at
 * least as long, with nothing after it. A line of backticks with a backtick after the mark opens no fence.
 */
export function fenceAfter(open: string | null, line: string): string | null {
  const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
  if (open) return mark && mark[0] === open[0] && mark.length >= open.length && line.trim() === mark ? null : open;
  return mark && !(mark[0] === "`" && line.trim().slice(mark.length).includes("`")) ? mark : null;
}

/**
 * True when the text has a line that is not a heading, an underline or blank.
 *
 * A plan with only empty headings tells the agent nothing.
 */
export function hasText(body: string): boolean {
  return body.split("\n").some((line) => line.trim().length > 0 && !/^ {0,3}#{1,6}(\s|$)/.test(line) && !/^ {0,3}(=+|-+)\s*$/.test(line));
}

/**
 * The body of a plan, a charter or a skill, made safe to sit unquoted inside the prompt.
 *
 * - With `cut`, a body over the limit is cut at a line end, and a last line says so.
 * - The title line goes, because the section heading gives the title.
 * - Every other heading goes down two levels, so `## Our strategy now` becomes `#### Our strategy now`. No line
 *   of the body opens a section of the prompt.
 * - A line of `=` or `-` under text makes that text a heading, so a blank line goes before it.
 * - A code fence the body leaves open is closed at its end, so nothing after the body is code.
 *   A line inside a fence is code, so it keeps its heading marks.
 */
export function safeBody(body: string, options: { keepTitle?: boolean; cut?: { maxChars: number; note: string } } = {}): string {
  let text = body.replace(/\r\n?/g, "\n");
  const cut = options.cut && text.length > options.cut.maxChars ? options.cut : null;
  if (cut) {
    text = text.slice(0, cut.maxChars);
    const end = text.lastIndexOf("\n");
    if (end > 0) text = text.slice(0, end);
  }
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.trim().length > 0);
  if (!options.keepTitle && first >= 0 && /^ {0,3}#(\s|$)/.test(lines[first]!)) lines.splice(0, first + 1);
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const inFence = fence !== null;
    fence = fenceAfter(fence, line);
    if (inFence || fence) {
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
  if (cut) result = `${result}\n\n${cut.note}`;
  return result;
}

/** One line of a record. A name or a text with a line break cannot open a section of its own. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The text on one line, ending in a period unless it ends in a period, an exclamation mark or a question mark. */
export const oneSentence = (text: string): string => {
  const line = oneLine(text);
  return /[.!?]$/.test(line) ? line : `${line}.`;
}
