import { documentLine } from "./function";
import { fingerprint, type Held } from "./held";
import type { PromptDocument, PromptInput } from "./types";
import { fence } from "./safe-text";

/** The thread. A resumed session gets only the new comments. */
export function threadSection(input: PromptInput, held: Held): string[] {
  const lines: string[] = [];
  const thread = held.fresh(input.thread, (c) => fingerprint("comment", c.author, c.createdAt, c.body));
  if (thread.length > 0) {
    lines.push("", "## Thread", thread.length < input.thread.length ? "The earlier comments are in this conversation. These are new, oldest first." : "Oldest first.");
    for (const c of thread) lines.push("", `${JSON.stringify(c.author)} (${c.createdAt}):`, fence(c.body));
  }
  return lines;
}

/** Why a document prints in full, as its heading says it. */
const sourceOf = (d: PromptDocument): string => (d.source === "answers" ? "document of the business function" : "document of this task");

// The review snapshot and its parts can all arrive on the same wake.
// Only substitute exact, complete matches in this prompt, never a prior revision.
function collectionReference(copy: PromptDocument, documents: PromptDocument[]): string | undefined {
  if (copy.source !== "task") return;
  const parts = documents.filter(d => d.source === "task" && d.body && d.body.length < copy.body.length);
  const keys: string[] = [];
  let offset = 0;
  while (offset < copy.body.length) {
    const part = parts.find(d => copy.body.startsWith(d.body, offset));
    if (!part) return;
    keys.push(JSON.stringify(part.key));
    offset += part.body.length;
    if (offset === copy.body.length) return "Same text as these task documents in order: " + keys.join(", ");
    if (!copy.body.startsWith("\n\n", offset)) return;
    offset += 2;
    parts.splice(parts.indexOf(part), 1);
  }
}

/**
 * The documents. A resumed session gets only the new and the changed documents. Each attached document that is no
 * document of the function has 1 line here, in every run.
 */
export function documentsSection(input: PromptInput, held: Held): string[] {
  const lines: string[] = [];
  const documents = held.fresh(input.documents, (d) => fingerprint("document", d.key, d.title, d.body));
  const heldDocuments = input.documents.filter((d) => !documents.includes(d));
  const listed = input.attachedDocuments ?? [];
  if (input.documents.length > 0 || listed.length > 0) {
    lines.push("", "## Documents");
    for (const d of listed) lines.push(documentLine(d));
    if (heldDocuments.length > 0) lines.push(`These documents are earlier in this conversation and did not change: ${heldDocuments.map((d) => JSON.stringify(d.key)).join(", ")}.`);
    for (const d of documents) lines.push("", `### ${JSON.stringify(d.title)} (key: ${d.key}, ${sourceOf(d)})`, collectionReference(d, documents) ?? fence(d.body));
  }
  return lines;
}
