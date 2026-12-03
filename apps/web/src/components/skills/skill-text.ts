const FRONTMATTER = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/;
const FIRST_HEADING = /^#{1,4}[ \t]+[^\n]*\n?/;

/** The text of a `SKILL.md` under its frontmatter. The page shows the name and the description beside the text. */
export function skillBody(markdown: string): string {
  return markdown.replace(/\r\n/g, "\n").replace(FRONTMATTER, "").trim();
}

/** One field of a `SKILL.md` front matter, as the reading view shows it: a line of text or a list. */
export interface FrontMatterField {
  key: string;
  value: string | string[];
}

const unquote = (text: string) => {
  const trimmed = text.trim();
  return (trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")) ? trimmed.slice(1, -1) : trimmed;
};

/**
 * The fields of a `SKILL.md` front matter, in the order the file has them, or null when the file has none.
 *
 * This reads for display only and never refuses: the server validates on save. It knows `key: value`, inline lists
 * `[a, b]`, lists of `- item` lines, and the `>` and `|` block scalars. The lines under a `- name: x` item are skipped.
 */
export function frontMatterFields(markdown: string): FrontMatterField[] | null {
  const match = markdown.replace(/\r\n/g, "\n").match(FRONTMATTER);
  if (!match) return null;
  const lines = match[0].split("\n").slice(1);
  const closing = lines.findIndex((line) => /^---[ \t]*$/.test(line));
  const block = lines.slice(0, closing === -1 ? lines.length : closing);
  const fields: FrontMatterField[] = [];
  let i = 0;
  while (i < block.length) {
    const line = block[i] ?? "";
    i += 1;
    const pair = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
    if (!pair) continue;
    const key = pair[1] as string;
    const rest = (pair[2] ?? "").trim();
    if (rest === ">" || rest === "|" || rest === ">-" || rest === "|-") {
      const parts: string[] = [];
      while (i < block.length && ((block[i] ?? "").trim() === "" || /^\s/.test(block[i] ?? ""))) {
        parts.push((block[i] ?? "").trim());
        i += 1;
      }
      fields.push({ key, value: rest.startsWith(">") ? parts.join(" ").trim() : parts.join("\n").trim() });
    } else if (rest === "") {
      const items: string[] = [];
      while (i < block.length && ((block[i] ?? "").trim() === "" || /^\s/.test(block[i] ?? "") || (block[i] ?? "").startsWith("- "))) {
        const item = (block[i] ?? "").trim();
        if (item.startsWith("- ")) items.push(unquote(item.slice(2)));
        i += 1;
      }
      fields.push({ key, value: items });
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      fields.push({ key, value: rest.slice(1, -1).split(",").map(unquote).filter((part) => part.length > 0) });
    } else {
      fields.push({ key, value: unquote(rest) });
    }
  }
  return fields;
}

/** The text of 1 part under its heading. The compare view shows the heading itself. */
export function partBody(text: string, heading: string | null): string {
  return (heading === null ? text : text.replace(FIRST_HEADING, "")).trim();
}
