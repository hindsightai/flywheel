import { z } from "zod";
import type { ApiCall } from "./client";
import type { AgentMcpEnv } from "./env";

export const documentParts = z.array(z.object({documentId:z.uuid(), revisionId:z.uuid()})).min(1).max(50);
export const partsHelp = " Instead of body, documentParts assembles an ordered snapshot of your current task's documents for a single review. Give each documentId and its current revisionId. A part without an opening H1 gets its title as a heading. Only the selected documents appear in the snapshot.";

// Copy immutable text into the existing reviewed revision. Later edits to the
// working documents must never change the material behind a pending approval.
export async function snapshotBody(api: ApiCall, env: AgentMcpEnv, input: {
  body?: string | undefined;
  documentParts?: z.infer<typeof documentParts> | undefined;
}, destinationKey?: string): Promise<string> {
  const parts = input.documentParts;
  if (!parts && input.body !== undefined) return input.body;
  if (!parts || input.body !== undefined) throw new Error("Give either body or documentParts.");
  if (!env.taskId || new Set(parts.map(p => p.documentId)).size !== parts.length)
    throw new Error("Choose distinct documents on the current task.");
  const sections: string[] = [];
  let length = 0;
  for (const part of parts) {
    const doc = await api<{id:string;ownerKind:string;ownerId:string;companyId:string;sourceTrust:unknown;title:string;key:string;currentRevision:{id:string;body:string}}>(
      "GET", `/api/v1/companies/${env.companyId}/documents/${part.documentId}`);
    if (doc.id !== part.documentId || doc.companyId !== env.companyId || doc.ownerKind !== "task" ||
        doc.ownerId !== env.taskId || doc.sourceTrust !== null || (destinationKey && doc.key === destinationKey))
      throw new Error("Use a trusted task document other than the review snapshot itself.");
    if (doc.currentRevision.id !== part.revisionId) throw new Error(`Reread ${doc.title} and select its current revision.`);
    const section = /^\s*#\s+\S/.test(doc.currentRevision.body) ? doc.currentRevision.body : "# " + doc.title.replace(/[\r\n]+/g, " ") + "\n\n" + doc.currentRevision.body;
    length += section.length + (sections.length ? 2 : 0);
    if (length > 500000) throw new Error("The selected documents exceed the delivery size limit.");
    sections.push(section);
  }
  return sections.join("\n\n");
}
