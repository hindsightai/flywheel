/** One part of a Markdown text: a heading of level 1 to 4 with the text under it, or the text before the first heading. */
export interface TextPart {
  /** The words of the heading. Null for the text before the first heading. */
  heading: string | null;
  /** The part in full: the heading line and the text under it, with no blank line at its start or end. */
  text: string;
}

/** How 1 part of the newer text compares with the part of the same heading in the earlier text. */
export interface PartChange {
  heading: string | null;
  status: "same" | "changed" | "added" | "removed";
  /** The part in the earlier text. Null for a part that the newer text adds. */
  before: string | null;
  /** The part in the newer text. Null for a part that the newer text removes. */
  after: string | null;
}

const FRONTMATTER = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/;
const HEADING = /^#{1,4}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The parts of a Markdown text, in order. The frontmatter is no part. A line that starts with `#` inside a fenced
 * code block is no heading. A text with no heading is 1 part, and an empty text has no part.
 */
export function partsOf(markdown: string): TextPart[] {
  const lines = markdown.replace(/\r\n/g, "\n").replace(FRONTMATTER, "").split("\n");
  const parts: Array<{ heading: string | null; lines: string[] }> = [{ heading: null, lines: [] }];
  let fence: string | null = null;
  for (const line of lines) {
    const mark = FENCE.exec(line)?.[1];
    if (mark && fence === null) fence = mark[0]!.repeat(mark.length);
    else if (mark && fence !== null && mark.startsWith(fence)) fence = null;
    const heading = fence === null && !mark ? HEADING.exec(line)?.[1] : undefined;
    if (heading !== undefined) parts.push({ heading: heading.trim(), lines: [line.trimEnd()] });
    else parts.at(-1)!.lines.push(line.trimEnd());
  }
  return parts.map((part) => ({ heading: part.heading, text: part.lines.join("\n").replace(/^\n+|\n+$/g, "") })).filter((part) => part.heading !== null || part.text !== "");
}

/**
 * The key of each part: its heading and how many earlier parts have the same heading. So 2 parts with 1 heading
 * compare in their order.
 */
function keyed(parts: TextPart[]): Array<{ key: string; part: TextPart }> {
  const seen = new Map<string, number>();
  return parts.map((part) => {
    const name = part.heading === null ? "" : `#${part.heading}`;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return { key: `${n}:${name}`, part };
  });
}

/**
 * Each part of 2 Markdown texts, marked same, changed, added or removed. A part is changed when the text under the
 * same heading differs. A heading with new words is 1 removed part and 1 added part. The list has the order of the
 * newer text, and a removed part is at its place in the earlier text.
 */
export function compareParts(before: string, after: string): PartChange[] {
  const earlier = keyed(partsOf(before));
  const newer = keyed(partsOf(after));
  const earlierByKey = new Map(earlier.map((entry) => [entry.key, entry.part]));
  const newerKeys = new Set(newer.map((entry) => entry.key));
  const changes: PartChange[] = [];
  let at = 0;
  const removedUpTo = (end: number) => {
    for (; at < end; at += 1) {
      const entry = earlier[at]!;
      if (!newerKeys.has(entry.key)) changes.push({ heading: entry.part.heading, status: "removed", before: entry.part.text, after: null });
    }
  };
  for (const { key, part } of newer) {
    const old = earlierByKey.get(key);
    if (!old) {
      changes.push({ heading: part.heading, status: "added", before: null, after: part.text });
      continue;
    }
    removedUpTo(earlier.findIndex((entry) => entry.key === key));
    changes.push({ heading: part.heading, status: old.text === part.text ? "same" : "changed", before: old.text, after: part.text });
  }
  removedUpTo(earlier.length);
  return changes;
}

/** How many parts a newer text adds, changes and removes, and how many parts the earlier text has. */
export function countPartChanges(before: string, after: string): { added: number; changed: number; removed: number; partsBefore: number } {
  const changes = compareParts(before, after);
  const count = (status: PartChange["status"]) => changes.filter((change) => change.status === status).length;
  return { added: count("added"), changed: count("changed"), removed: count("removed"), partsBefore: changes.length - count("added") };
}
