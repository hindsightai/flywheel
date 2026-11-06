import { planSections } from "@/lib/plan-sections";

/** What a revision did to one heading of the plan. */
export type SectionChange = "same" | "changed" | "new" | "removed";

/** A run of words in a changed heading: the same in both revisions, added by the revision, or removed by it. */
export interface WordPart {
  text: string;
  change: "same" | "added" | "removed";
}

/** One heading of the plan against the revision before it. The text is plain text, with no markdown marks. */
export interface PlanSectionDiff {
  heading: string | null;
  change: SectionChange;
  text: string;
  words: WordPart[];
}

/** A diff of two long texts costs this many cells at most. Past it, the heading shows as removed and added whole. */
const MAX_CELLS = 4_000_000;

/** Markdown as plain text, line by line: a list item keeps a bullet, and emphasis, code and link marks go. */
export function plainText(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*)[-*+]\s+/, "$1• ")
        .replace(/^(\s*)#{1,6}\s+/, "$1")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|`)/g, ""),
    )
    .join("\n");
}

/** Words with the space after each one, so the parts join back into the text. */
function tokens(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

/** Adjacent parts with the same change become one part. */
function merge(parts: WordPart[]): WordPart[] {
  const out: WordPart[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last && last.change === part.change) last.text += part.text;
    else out.push({ ...part });
  }
  return out;
}

/** The words a text adds and removes against the text before it: the longest common run of words stays. */
export function diffWords(text: string, previous: string): WordPart[] {
  if (text === previous) return text === "" ? [] : [{ text, change: "same" }];
  const a = tokens(previous);
  const b = tokens(text);
  if (a.length * b.length > MAX_CELLS) return merge([{ text: previous, change: "removed" }, { text, change: "added" }].filter((part) => part.text !== "") as WordPart[]);
  // The length of the longest common run from each pair of positions to the end.
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i * width + j] = a[i]!.trim() === b[j]!.trim() ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }
  const parts: WordPart[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i]!.trim() === b[j]!.trim()) {
      parts.push({ text: b[j]!, change: "same" });
      i += 1;
      j += 1;
    } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) {
      parts.push({ text: a[i]!, change: "removed" });
      i += 1;
    } else {
      parts.push({ text: b[j]!, change: "added" });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) parts.push({ text: a[i]!, change: "removed" });
  for (; j < b.length; j += 1) parts.push({ text: b[j]!, change: "added" });
  return merge(parts);
}

const keyOf = (heading: string | null) => (heading ?? "").trim().toLowerCase();

/**
 * A revision of the plan against the revision before it, heading by heading.
 *
 * The plan has fixed headings, so a heading is the unit a person checks. The headings come in the revision's
 * order. A heading the revision dropped comes last, marked as removed.
 */
export function diffPlan(body: string, previous: string): PlanSectionDiff[] {
  const before = new Map(planSections(previous).map((section) => [keyOf(section.heading), section]));
  const seen = new Set<string>();
  const out: PlanSectionDiff[] = planSections(body).map((section) => {
    const key = keyOf(section.heading);
    seen.add(key);
    const text = plainText(section.text);
    const old = before.get(key);
    if (!old) return { heading: section.heading, change: "new", text, words: [{ text, change: "added" }] };
    const oldText = plainText(old.text);
    if (oldText === text) return { heading: section.heading, change: "same", text, words: [{ text, change: "same" }] };
    return { heading: section.heading, change: "changed", text, words: diffWords(text, oldText) };
  });
  for (const [key, section] of before) {
    if (seen.has(key)) continue;
    const text = plainText(section.text);
    out.push({ heading: section.heading, change: "removed", text, words: [{ text, change: "removed" }] });
  }
  return out;
}
