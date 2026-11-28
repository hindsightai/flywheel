import type { DocumentHeading, DocumentSection } from "@hindsight-os/shared";

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;

/**
 * Each section of a Markdown body, in the order of the document. A heading is a line of 1 to 6 `#` marks and a space.
 * A line inside a code fence is never a heading. A heading that is a line of `=` or `-` under its text is not read.
 */
function sectionsIn(body: string): DocumentSection[] {
  const headings: Array<{ heading: string; level: number; start: number }> = [];
  let fence: string | null = null;
  let offset = 0;
  for (const raw of body.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark && mark.startsWith(fence) && line.trim() === mark) fence = null;
    } else if (mark) {
      fence = mark;
    } else {
      const found = HEADING.exec(line);
      if (found) headings.push({ heading: (found[2] ?? "").replace(/(^|[ \t]+)#+[ \t]*$/, "").trim(), level: found[1]!.length, start: offset });
    }
    offset += raw.length + 1;
  }
  return headings.map((heading, index) => {
    const next = headings.slice(index + 1).find((later) => later.level <= heading.level);
    return { heading: heading.heading, level: heading.level, body: body.slice(heading.start, next?.start ?? body.length).replace(/\s+$/, "") };
  });
}

/** Each heading of the body with its level and the size of its section. Empty for a body with no heading. */
export function outlineOf(body: string): DocumentHeading[] {
  return sectionsIn(body).map((section) => ({ heading: section.heading, level: section.level, chars: section.body.length }));
}

/** Each section whose heading has this text, in the order of the document. Empty when no heading has it. */
export function sectionsOf(body: string, heading: string): DocumentSection[] {
  const wanted = heading.trim();
  return sectionsIn(body).filter((section) => section.heading === wanted);
}
