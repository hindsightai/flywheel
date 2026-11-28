import { PACING_DEFAULTS } from "@hindsight-os/shared";
import { attachedBy, documentLine } from "./function";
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
const sourceOf = (d: PromptDocument): string => (d.source === "attached" ? `attached by ${attachedBy(d.attachedBy)}` : d.source === "answers" ? "document of the business function" : "document of this task");

/**
 * The documents. A resumed session gets only the new and the changed documents. Each attached document that does not
 * print and is no document of the function has 1 line here, in every run.
 */
export function documentsSection(input: PromptInput, held: Held): string[] {
  const lines: string[] = [];
  const documents = held.fresh(input.documents, (d) => fingerprint("document", d.key, d.title, d.body));
  const heldDocuments = input.documents.filter((d) => !documents.includes(d));
  const listed = input.attachedDocuments ?? [];
  if (input.documents.length > 0 || listed.length > 0) {
    lines.push("", "## Documents");
    for (const d of listed) lines.push(documentLine(d, input.documentPromptChars ?? PACING_DEFAULTS.documentPromptChars));
    if (heldDocuments.length > 0) lines.push(`These documents are earlier in this conversation and did not change: ${heldDocuments.map((d) => JSON.stringify(d.key)).join(", ")}.`);
    for (const d of documents) lines.push("", `### ${JSON.stringify(d.title)} (key: ${d.key}, ${sourceOf(d)})`, fence(d.body));
  }
  return lines;
}
