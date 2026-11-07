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

/**
 * A line of page data, not of the text a reader reads: "Title:", "Title tag:", "Meta description:", "URL:" and the
 * like. An agent writes these at the top of an article for the person who publishes it.
 */
const PAGE_DATA = /^(title|title tag|seo title|meta title|meta description|description|url|slug|last checked|search term|target term|keywords?)\s*:/i;

/** The paragraphs of a text that a reader reads, without Markdown marks. Headings, tables, code, rules and page data are left out. */
export function paragraphsOf(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => !PAGE_DATA.test(plain(line)) && !/^\s*([-*_])\1{2,}\s*$/.test(line))
    .join("\n")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block !== "" && !block.startsWith("#") && !block.startsWith("|") && !block.startsWith("```"))
    .map((block) => plain(block.replace(/\n/g, " ")))
    .filter((block) => block !== "");
}

/** The first paragraph of a text that is a sentence, without its Markdown marks. Headings, labels, tables and page data are skipped. */
export function summaryOf(text: string): string {
  return paragraphsOf(text).find((block) => block.split(" ").length >= SUMMARY_MIN_WORDS) ?? "";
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
