/**
 * The words of a deliverable as a short text: its first heading, and its first paragraph that is a sentence.
 *
 * The gallery card that drew these is gone: the gallery reads work products now. What the team learned still
 * shows the summary of a skill's content.
 */

/** The first Markdown heading of a text, without its marks. Null when the text has none. */
export function headingOf(text: string): string | null {
  const line = text.split("\n").find((candidate) => /^#{1,3}\s+\S/.test(candidate.trim()));
  return line ? plain(line.trim().replace(/^#{1,3}\s+/, "")) : null;
}

/** Fewer words than this is a label, such as "Scope", and no summary. */
const SUMMARY_MIN_WORDS = 6;

/** The first paragraph of a text that is a sentence, without its Markdown marks. Headings, labels and tables are skipped. */
export function summaryOf(text: string): string {
  const paragraph = text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => !block.startsWith("#") && !block.startsWith("|") && !block.startsWith("```"))
    .map((block) => plain(block.replace(/\n/g, " ")))
    .find((block) => block.split(" ").length >= SUMMARY_MIN_WORDS);
  return paragraph ?? "";
}

/** Text without Markdown marks: links keep their words, and emphasis, code marks and list marks go. */
const plain = (text: string): string =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/^\s*([-+]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
