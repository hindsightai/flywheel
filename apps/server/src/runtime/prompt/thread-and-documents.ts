import type { Held } from "./held";
import type { PromptInput } from "./input";
import { fence, fingerprint } from "./safe-text";

/** The thread. A resumed session gets only the new comments. */
export function threadSection(input: PromptInput, held: Held): string[] {
  const lines: string[] = [];
  const fresh = held.fresh;
  const thread = fresh(input.thread, (c) => fingerprint("comment", c.author, c.createdAt, c.body));
  if (thread.length > 0) {
    lines.push("", "## Thread", thread.length < input.thread.length ? "The earlier comments are in this conversation. These are new, oldest first." : "Oldest first.");
    for (const c of thread) lines.push("", `${JSON.stringify(c.author)} (${c.createdAt}):`, fence(c.body));
  }
  return lines;
}

/** The documents. A resumed session gets only the new and the changed documents. */
export function documentsSection(input: PromptInput, held: Held): string[] {
  const lines: string[] = [];
  const fresh = held.fresh;
  const documents = fresh(input.documents, (d) => fingerprint("document", d.key, d.title, d.body));
  const heldDocuments = input.documents.filter((d) => !documents.includes(d));
  if (input.documents.length > 0) {
    lines.push("", "## Documents");
    if (heldDocuments.length > 0) lines.push(`These documents are earlier in this conversation and did not change: ${heldDocuments.map((d) => JSON.stringify(d.key)).join(", ")}.`);
    for (const d of documents) lines.push("", `### ${JSON.stringify(d.title)} (key: ${d.key})`, fence(d.body));
  }
  return lines;
}
