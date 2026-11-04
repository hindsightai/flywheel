/**
 * Task identifiers written in prose become links to the task.
 *
 * The Boss's report: "Site wide, references to issues aren't linked so the site navigation is completely
 * broken." An agent writes "this is blocked by TIDEWA-87" in a comment, and the Chief writes "the tree is on
 * your desk", and neither goes anywhere. Paperclip links `MEDA-410` wherever it appears, including inside a
 * document's own text, and that is the difference between reading a thread and being able to move through it.
 *
 * A remark plugin rather than a renderer, so one change covers every comment, every document and every line
 * the Chief says: all three go through `Markdown`.
 */

/** `TaskIdentifier`'s own shape, two to six capitals and a number. A match is never the tail of a longer word. */
const IDENTIFIER = /(?<![A-Za-z0-9-])([A-Z]{2,6}-[1-9][0-9]*)(?![A-Za-z0-9-])/g;

interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

/** The text of one node split into plain runs and links. Returns null when there is nothing to link. */
function split(value: string, pattern: RegExp, href: (identifier: string) => string): Node[] | null {
  const parts: Node[] = [];
  let last = 0;
  for (const match of value.matchAll(pattern)) {
    const at = match.index;
    const identifier = match[1]!;
    if (at > last) parts.push({ type: "text", value: value.slice(last, at) });
    parts.push({ type: "link", url: href(identifier), children: [{ type: "text", value: identifier }] });
    last = at + identifier.length;
  }
  if (parts.length === 0) return null;
  if (last < value.length) parts.push({ type: "text", value: value.slice(last) });
  return parts;
}

/**
 * Left alone: code, because an identifier inside backticks is being shown rather than referred to, and a link
 * that already exists, because the author chose where it goes.
 */
const OPAQUE = new Set(["code", "inlineCode", "link", "linkReference", "definition", "image"]);

/** Every identifier links to its task. */
export function linkifyIdentifiers(slug: string): () => (tree: Node) => void {
  const href = (identifier: string) => `/c/${slug}/tasks/${identifier}`;
  const walk = (node: Node): void => {
    if (!node.children) return;
    const next: Node[] = [];
    for (const child of node.children) {
      if (OPAQUE.has(child.type)) {
        next.push(child);
        continue;
      }
      if (child.type === "text" && typeof child.value === "string") {
        const parts = split(child.value, IDENTIFIER, href);
        if (parts) {
          next.push(...parts);
          continue;
        }
        next.push(child);
        continue;
      }
      walk(child);
      next.push(child);
    }
    node.children = next;
  };
  return () => walk;
}

/** Plain text cut into runs: a run with `identifier` names a task, a run without one is plain text. For a line that does not go through `Markdown`. */
export function identifierRuns(value: string): { text: string; identifier: string | null }[] {
  const runs: { text: string; identifier: string | null }[] = [];
  let last = 0;
  for (const match of value.matchAll(IDENTIFIER)) {
    if (match.index > last) runs.push({ text: value.slice(last, match.index), identifier: null });
    runs.push({ text: match[1]!, identifier: match[1]! });
    last = match.index + match[1]!.length;
  }
  if (last < value.length) runs.push({ text: value.slice(last), identifier: null });
  return runs;
}
