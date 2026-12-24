import { businessFunctions, documentAnnotations, requestThreadMessages, requestThreads, taskActivity, taskComments, type Executor } from "@hindsightai/db";
import { WORK_PRODUCT_DELIVERABLE_KEY, type ApprovalSubject, type RequestThreadReply } from "@hindsightai/shared";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { findAgent } from "../repos/agents";
import { findFunction } from "../repos/business-functions";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { findInteraction } from "../repos/interactions";
import { findTask } from "../repos/tasks";
import { findWorkProduct } from "../repos/work-products";
import { answerInWords } from "./interactions";
import { speakerOf } from "./speaker";

/** One note of the person. Its `sourceId` says where the person wrote it. */
export interface NoteSource {
  inboxIntent?: RequestThreadReply["intent"];
  companyId: string;
  /**
   * `inbox:<message id>`, `comment:<id>`, `verdict:<task id>:r<n>`, `answer:<id>` or `brief:<task id>`. An answer is a note only when the
   * server asked the question, such as a question of the install.
   */
  sourceId: string;
}

/** A note with its words, its writer, and the task, the function and the team it is about. */
export interface ReadNote extends NoteSource {
  taskId: string | null;
  inboxSubject?: string;
  inboxThreadId?: string;
  inboxOwnerAgentId?: string | null;
  interactionId?: string;
  reviewedRevisionId?: string;
  personId: string;
  businessFunctionId: string;
  teamId: string;
  at: Date;
  /** The name of the person who wrote the note. */
  speaker: string;
  text: string;
  /** The version of the work product that a send-back note is about. Null for each other note. */
  version: NoteVersion | null;
  /**
   * The agent that the server woke with the note, to change the request the agent made. Null for each other note.
   * A held send-out goes back to the agent that holds the task, so it gives null.
   */
  sentBackTo: string | null;
  /** True for the note of a verdict that sent the work back for a change. */
  sentBack: boolean;
}

/** One version of the deliverable of a work product, and the passage that the person marked on it. */
export interface NoteVersion {
  workProductTitle: string;
  revisionNumber: number;
  /** The newest open passage that the person marked on the version. Null when the person marked none. */
  marked: string | null;
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** True when the person typed words in the answer: a note, a reason, an other text or the reason of a verdict. */
function answerHasWords(result: Record<string, unknown>): boolean {
  if (str(result.note).trim() || str(result.reason).trim()) return true;
  if (arr(result.answers).some((given) => str((given as { otherText?: unknown }).otherText).trim())) return true;
  return arr(result.verdicts).some((verdict) => str((verdict as { reason?: unknown }).reason).trim());
}

/**
 * The notes of the person. `readNote` reads one note by its source. `readNoteWithin` reads it on the caller's
 * transaction, so it reads a decision that is not committed yet.
 */
export function createPersonNotes(deps: { db: Executor }) {
  return {
    readNote: (source: NoteSource) => notesOn(deps.db).readNote(source),
    readNoteWithin: (tx: Executor, source: NoteSource) => notesOn(tx).readNote(source),
  };
}

function notesOn(db: Executor) {

  /**
   * The function of a note's task. A task with no function, such as a chat thread, takes the function of the agent
   * it is assigned to: the agent's own function, else the function the agent leads.
   */
  async function functionOf(companyId: string, task: { businessFunctionId: string | null; assigneeKind: string | null; assigneeId: string | null }) {
    if (task.businessFunctionId) return findFunction(db, companyId, task.businessFunctionId);
    if (task.assigneeKind !== "agent" || !task.assigneeId) return null;
    const agent = await findAgent(db, companyId, task.assigneeId);
    if (agent?.businessFunctionId) return findFunction(db, companyId, agent.businessFunctionId);
    const led = await db.select().from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.leadAgentId, task.assigneeId))).limit(2);
    if (led.length) return led.length === 1 ? led[0]! : null;
    if (!agent?.teamId) return null;
    const candidates = await db.select().from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, agent.teamId))).limit(2);
    return candidates.length === 1 ? candidates[0]! : null;
  }

  /**
   * The version that a decided request is about: the current version of the deliverable of the task's work product.
   * A held send-out is about it, and so is a request with no subject. Null for each other request. The read runs
   * after the commit of the decision, so it can give a version that an agent wrote in between.
   */
  async function versionOf(companyId: string, request: { taskId: string; payload: unknown }, personId: string): Promise<NoteVersion | null> {
    const payload = request.payload as { subject?: ApprovalSubject; effect?: { kind: string } | null } | null;
    if (payload?.effect?.kind !== "send_out" && payload?.subject && payload.subject.kind !== "unrenderable") return null;
    const task = await findTask(db, companyId, request.taskId);
    const workProduct = task?.workProductId ? await findWorkProduct(db, companyId, task.workProductId) : null;
    const doc = workProduct ? await findDocumentByOwnerKey(db, companyId, "work_product", workProduct.id, WORK_PRODUCT_DELIVERABLE_KEY) : null;
    const revision = doc?.currentRevisionId ? await findRevisionById(db, companyId, doc.currentRevisionId) : null;
    if (!workProduct || !revision) return null;
    const [mark] = await db
      .select({ quote: documentAnnotations.quote })
      .from(documentAnnotations)
      .where(and(eq(documentAnnotations.companyId, companyId), eq(documentAnnotations.revisionId, revision.id), eq(documentAnnotations.createdByKind, "user"), eq(documentAnnotations.createdById, personId), isNull(documentAnnotations.resolvedAt)))
      .orderBy(desc(documentAnnotations.createdAt))
      .limit(1);
    return { workProductTitle: workProduct.title, revisionNumber: revision.revisionNumber, marked: mark?.quote ?? null };
  }

  /** The note behind a source id, or null when it is no note of the person on a task of a function. */
  async function readNote(source: NoteSource): Promise<ReadNote | null> {
    const { companyId, sourceId } = source;
    const [prefix, id, round] = sourceId.split(":");
    if (!id) return null;
    let found: { taskId: string; personId: string; text: string; at: Date; interactionId?: string; reviewedRevisionId?: string; version?: NoteVersion | null; sentBackTo?: string | null; sentBack?: boolean } | null = null;
    if (prefix === "inbox") {
      const [row] = await db.select({ message: requestThreadMessages, thread: requestThreads }).from(requestThreadMessages)
        .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
        .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.id, id)));
      if (!row || row.message.sender.kind !== "user" || !row.message.body.trim()) return null;
      const { message, thread } = row;
      const task = thread.sourceTaskId ? await findTask(db, companyId, thread.sourceTaskId) : null;
      let fn = task ? await functionOf(companyId, task) : null;
      if (!fn && thread.ownerAgentId) fn = await functionOf(companyId, { businessFunctionId: null, assigneeKind: "agent", assigneeId: thread.ownerAgentId });
      if (!fn && thread.teamId) {
        const candidates = await db.select().from(businessFunctions)
          .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, thread.teamId))).limit(2);
        if (candidates.length === 1) fn = candidates[0]!;
      }
      if (!fn || (thread.teamId && fn.teamId !== thread.teamId)) return null;
      const personId = row.message.sender.id;
      const speaker = await speakerOf(db, companyId, { kind: "user", id: personId });
      return { companyId, sourceId, taskId: task?.id ?? null, inboxSubject: thread.subject, inboxThreadId: thread.id, inboxOwnerAgentId: thread.ownerAgentId, personId, businessFunctionId: fn.id, teamId: fn.teamId,
        at: message.createdAt, speaker: speaker.name, text: message.body.trim(), version: null, sentBackTo: null, sentBack: false };
    }
    if (prefix === "comment") {
      const [row] = await db.select().from(taskComments).where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id))).limit(1);
      if (!row || row.authorKind !== "user" || !row.authorId || row.sourceTrust || !row.body.trim()) return null;
      found = { taskId: row.taskId, personId: row.authorId, text: row.body.trim(), at: row.createdAt };
    } else if (prefix === "brief") {
      const task = await findTask(db, companyId, id);
      // Only a task the person wrote holds the person's words. A stage task or a suggested task holds server text.
      if (!task || !task.fromPerson || task.createdByKind !== "user" || !task.createdById) return null;
      const text = [task.title, task.description.trim()].filter(Boolean).join("\n\n");
      found = { taskId: task.id, personId: task.createdById, text, at: task.createdAt };
    } else if (prefix === "answer") {
      const row = await findInteraction(db, companyId, id);
      // An answer to a question that an agent asked is the answer to that question. The server wakes the agent with it.
      if (!row || row.requestedByAgentId || row.kind === "approve" || row.resolvedByKind !== "user" || !row.resolvedById || !row.resolvedAt || !answerHasWords(row.result ?? {})) return null;
      found = { interactionId:row.id, taskId: row.taskId, personId: row.resolvedById, text: answerInWords(row, row.status, row.result ?? {}), at: row.resolvedAt };
    } else if (prefix === "verdict" && round?.startsWith("r")) {
      // The round counts every decision on the task's approve requests, oldest first.
      const n = Number(round.slice(1));
      const decisions = await db.select().from(taskActivity).where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, id), eq(taskActivity.kind, "approval_decided"))).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
      const decision = Number.isInteger(n) && n > 0 ? decisions[n - 1] : undefined;
      const note = str(decision?.data.note).trim();
      if (!decision || decision.actorKind !== "user" || !decision.actorId || !note) return null;
      const request = await findInteraction(db, companyId, str(decision.data.interactionId));
      const effect = (request?.payload as { effect?: { kind: string } | null } | undefined)?.effect;
      const sentBackTo = request && decision.data.status === "change_requested" && effect?.kind !== "send_out" ? request.requestedByAgentId : null;
      found = { ...(request ? {interactionId:request.id} : {}), ...(typeof request?.payload.revisionId === "string" ? {reviewedRevisionId: request.payload.revisionId}:{}), taskId: id, personId: decision.actorId, text: note, at: decision.createdAt, version: request ? await versionOf(companyId, request, decision.actorId) : null, sentBackTo, sentBack: decision.data.status === "change_requested" };
    }
    if (!found) return null;
    const task = await findTask(db, companyId, found.taskId);
    const fn = task ? await functionOf(companyId, task) : null;
    if (!task || !fn) return null;
    const speaker = await speakerOf(db, companyId, { kind: "user", id: found.personId });
    return { ...(found.interactionId ? {interactionId:found.interactionId}:{}), ...(found.reviewedRevisionId ? {reviewedRevisionId:found.reviewedRevisionId}:{}), companyId, sourceId, taskId: task.id, personId: found.personId, businessFunctionId: fn.id, teamId: fn.teamId, at: found.at, speaker: speaker.name, text: found.text, version: found.version ?? null, sentBackTo: found.sentBackTo ?? null, sentBack: found.sentBack ?? false };
  }

  return { readNote };
}

export type PersonNotes = ReturnType<typeof createPersonNotes>;
