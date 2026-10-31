/**
 * Task and work item identifiers written in prose become links to the task or the work item.
 *
 * The Boss's report: "Site wide, references to issues aren't linked so the site navigation is completely
 * broken." An agent writes "this is blocked by TIDEWA-87" in a comment, and the Chief writes "the tree is on
 * your desk", and neither goes anywhere. Paperclip links `MEDA-410` wherever it appears, including inside a
 * document's own text, and that is the difference between reading a thread and being able to move through it.
 *
 * A remark plugin rather than a renderer, so one change covers every comment, every document and every line
 * the Chief says: all three go through `Markdown`.
 */

/** `TaskIdentifier`'s own shape, two to six capitals and a number. */
const TASK_PREFIX = "[A-Z]{2,6}";

/** The prefix of a work item that is in no pipeline. A pipeline's work item uses the pipeline key in upper case. */
const CASE_PREFIX = "CASE";

/**
 * One pattern for both kinds. A work item prefix comes first, so `CASE-7` and `SUP-3` are work items when
 * `SUP` is a pipeline key. A pipeline key can be longer than six letters and can hold hyphens.
 * A match is never the tail of a longer word.
 */
function identifierPattern(casePrefixes: string[]): RegExp {
  const escaped = casePrefixes.map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&"));
  return new RegExp(`(?<![A-Za-z0-9-])((?:${[...escaped, TASK_PREFIX].join("|")})-[1-9][0-9]*)(?![A-Za-z0-9-])`, "g");
}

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

/**
 * `caseKeys` are the organization's pipeline keys. An identifier with one of them, or with `CASE`, links to the
 * work item. Every other identifier links to the task.
 */
export function linkifyIdentifiers(slug: string, caseKeys: readonly string[] = []): () => (tree: Node) => void {
  const casePrefixes = [...new Set([CASE_PREFIX, ...caseKeys.map((key) => key.toUpperCase())])].sort((a, b) => b.length - a.length);
  const pattern = identifierPattern(casePrefixes);
  const isCase = (identifier: string) => casePrefixes.includes(identifier.slice(0, identifier.lastIndexOf("-")));
  const href = (identifier: string) => `/c/${slug}/${isCase(identifier) ? "cases" : "tasks"}/${identifier}`;
  const walk = (node: Node): void => {
    if (!node.children) return;
    const next: Node[] = [];
    for (const child of node.children) {
      if (OPAQUE.has(child.type)) {
        next.push(child);
        continue;
      }
      if (child.type === "text" && typeof child.value === "string") {
        const parts = split(child.value, pattern, href);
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
