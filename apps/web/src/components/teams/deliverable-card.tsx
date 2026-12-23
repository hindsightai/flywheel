/**
 * The words of a deliverable as a short text: its first heading, and its first paragraph that is a sentence.
 *
 * The week block and the card of a sent-out work product read them.
 */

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
    .map(plain)
    .filter((block) => block !== "");
}

const prose = (value: string) => paragraphsOf(value).find(block => block.split(" ").length >= SUMMARY_MIN_WORDS);

export function preferredOpening(text: string): string {
  // Prefer an explicit summary, bounded by the next heading, over front matter.
  const inline = /^(?:\*\*)?(?:executive[ \t]+)?summary:(?:\*\*)?[ \t]+(.+)$/im.exec(text);
  if (inline?.[1]) return plain(inline[1]);
  const summary = /^#{1,6}[ \t]+(?:executive[ \t]+)?summary[ \t]*:?\s*$/im.exec(text);
  if (summary) {
    const body = text.slice(summary.index + summary[0].length).split(/^#{1,6}[ \t]/m, 1)[0] ?? "";
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(body)) {
      const status = paragraphsOf(text.slice(0, summary.index)).find(line => /^status:\s+\S/i.test(line));
      if (status) return status;
    }
    const paragraph = prose(body);
    if (paragraph) return paragraph;
  }
  const section = /^#{2,6}[ \t]+.+$/m.exec(text);
  if (section) {
    const intro = paragraphsOf(text.slice(0, section.index));
    // Prefer a compact list of named readings over a source note, never an arbitrary list.
    const firstBlock = text.slice(section.index + section[0].length).trim().split(/\n\s*\n/, 1)[0] ?? "";
    const rows = firstBlock.split("\n");
    if (rows.length >= 2 && rows.length <= 4 && firstBlock.length <= 260 &&
        rows.every(line => /^\s*[-+*]\s+[^:]+:\s*\S*\d/.test(line)) &&
        intro.some(line => /\b(?:data|numbers?|figures?|readings?|results?) (?:come|comes|are taken|were taken) from\b/i.test(line))) {
      return plain(firstBlock);
    }
    if (intro.length && intro.every(line => /^(?:date(?: of [^:]{1,32})?|sources?|prepared by|updated|author)\s*:/i.test(line))) {
      const body = text.slice(section.index);
      // Adjacent short findings below a table can describe different parts of the same result.
      const firstSection = body.slice(section[0].length).split(/^#{1,6}[ \t]/m, 1)[0] ?? "";
      if (firstSection.trimStart().startsWith("|")) {
        const findings = paragraphsOf(firstSection);
        const start = findings.findIndex(line => line.split(" ").length >= SUMMARY_MIN_WORDS);
        if (start >= 0) {
          let result = findings[start]!;
          for (const line of findings.slice(start + 1, start + 3)) {
            if (result.length + line.length + 1 > 260) break;
            result += " " + line;
          }
          return result;
        }
      }
      return prose(body) ?? "";
    }
  }
  return "";
}

/** The first paragraph of a text that is a sentence, without its Markdown marks. Headings, labels, tables and page data are skipped. */
export function summaryOf(text: string): string {
  const opening = preferredOpening(text);
  if (opening) return opening;
  // A list below an opening table can depend on its heading for meaning.
  // Preview the table's own columns instead of extracting unrelated prose.
  const start = text.trimStart().replace(/^#[ \t]+[^\n]*\n/, "").trimStart();
  const table = /^\|([^\n]+)\r?\n\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*\r?\n\|/.exec(start);
  if (table?.[1]) {
    const labels = table[1].split(/(?<!\\)\|/).map(cell => plain(cell.replaceAll("\\|", "|"))).filter(Boolean);
    if (labels.length) return labels.join(" · ");
  }
  const section = /^#{2,6}[ \t]+.+$/m.exec(text);
  if (section) {
    const preamble = text.slice(0, section.index);
    // Prefer the body over dated source or revision notes. Dates in ordinary prose are content.
    if (/\b(?:read|checked|updated|revised|reviewed|accessed|retrieved)\b[^\n]{0,32}\b\d{4}-\d{2}-\d{2}\b/i.test(preamble)) {
      const body = prose(text.slice(section.index).replace(/^#{2,6}[ \t]+.+$/gm, "\n"));
      if (body) return body;
    }
  }
  return prose(text) ?? "";
}

/** Text without Markdown marks: links keep their words, and emphasis, code marks and list marks go. */
const plain = (text: string): string =>
  text
    .replace(/^[ \t]*(?:>[ \t]+)+/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/^\s*([-+]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
