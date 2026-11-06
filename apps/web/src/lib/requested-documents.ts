import { ApprovePayload, type ApprovalSubject, type TaskInteraction } from "@hindsight-os/shared";

/** A document that a request on a task names. Another owner may hold it, as a pipeline holds a plan. */
export interface RequestedDocument {
  documentId: string;
  title: string;
  request: TaskInteraction;
  /** The revision the request asks about, as the request holds it. Null when the request holds no copy. */
  subject: Extract<ApprovalSubject, { kind: "plan" | "document" }> | null;
  /** True while the request waits on the person. */
  waits: boolean;
}

/** The document an `approve` request asks a person to read, or null. A preview keeps the review page and its gates. */
function documentOfRequest(request: TaskInteraction): RequestedDocument | null {
  if (request.kind !== "approve") return null;
  const payload = ApprovePayload.safeParse(request.payload).data;
  if (!payload || payload.previewWorkProductId) return null;
  const waits = request.status === "pending";
  const subject = payload.subject?.kind === "plan" || payload.subject?.kind === "document" ? payload.subject : null;
  if (payload.effect?.kind === "accept_plan") return { documentId: payload.effect.documentId, title: subject?.title ?? request.title, request, subject, waits };
  // A deliverable keeps the review page, and a sealed hire or tool call has no document to change.
  const elsewhere = payload.effect?.kind === "send_out" || payload.effect?.kind === "hire_agent" || payload.effect?.kind === "run_tool_call";
  if (payload.subject?.kind === "document" && payload.subject.documentId && !elsewhere) return { documentId: payload.subject.documentId, title: payload.subject.title, request, subject: payload.subject, waits };
  return null;
}

/** Every document the requests on a task name, once each. The newest request of a document wins. */
export function requestedDocuments(requests: readonly TaskInteraction[]): RequestedDocument[] {
  const byDocument = new Map<string, RequestedDocument>();
  for (const request of requests) {
    const found = documentOfRequest(request);
    if (!found) continue;
    const held = byDocument.get(found.documentId);
    if (!held || found.waits || (!held.waits && found.request.createdAt > held.request.createdAt)) byDocument.set(found.documentId, found);
  }
  return [...byDocument.values()];
}

/** The oldest request that waits on the person and asks them to read a document. */
export function requestToReadFirst(requests: readonly TaskInteraction[]): RequestedDocument | null {
  return (
    requestedDocuments(requests)
      .filter((document) => document.waits)
      .sort((a, b) => a.request.pendingSince.localeCompare(b.request.pendingSince))[0] ?? null
  );
}
