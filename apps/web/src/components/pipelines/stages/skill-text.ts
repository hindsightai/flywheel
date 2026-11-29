const FRONTMATTER = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/;
const FIRST_HEADING = /^#{1,4}[ \t]+[^\n]*\n?/;

/** The text of a `SKILL.md` under its frontmatter. The page shows the name and the description beside the text. */
export function skillBody(markdown: string): string {
  return markdown.replace(/\r\n/g, "\n").replace(FRONTMATTER, "").trim();
}

/** The text of 1 part under its heading. The compare view shows the heading itself. */
export function partBody(text: string, heading: string | null): string {
  return (heading === null ? text : text.replace(FIRST_HEADING, "")).trim();
}
