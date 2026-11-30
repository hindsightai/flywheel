import { and, eq } from "drizzle-orm";
import { documents, type Executor } from "@hindsight-os/db";
import { ANSWERS_DOCUMENT } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";

export interface AnswerRecorderDeps {
  log: Logger;
  /** The function's answers document, written on the caller's transaction. */
  documents: { appendWithin(tx: Executor, companyId: string, id: string, text: string, summary: string, actor: RequestActor): Promise<void> };
}

/**
 * Writes what the boss answered into "What the boss told the team" of a business function.
 *
 * A setup answer, a connection and the answer to a question of an agent all land here, newest last. Later runs and
 * the other agents of the function read the document.
 */
export function createAnswerRecorder(deps: AnswerRecorderDeps) {
  /**
   * The answer, into the function's answers document, under `work.title` as its heading.
   *
   * Work under no function, or a function with no answers document (made before this), writes nothing. A close
   * with no actor writes nothing and logs it, so a future caller cannot drop an answer in silence.
   *
   * The append locks the company row. A caller that also updates a task calls this first: the company row comes
   * before the task row.
   */
  return async function recordAnswerWithin(tx: Executor, companyId: string, work: { id: string; title: string; businessFunctionId: string | null }, resolution: string, actor: RequestActor | null): Promise<void> {
    if (!work.businessFunctionId) return;
    if (!actor) {
      deps.log.warn("answer not recorded: no actor", { companyId, workId: work.id });
      return;
    }
    const fn = await findFunction(tx, companyId, work.businessFunctionId);
    if (!fn?.pipelineId) return;
    const [doc] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId), eq(documents.key, ANSWERS_DOCUMENT.key)))
      .limit(1);
    if (!doc) return;
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    await deps.documents.appendWithin(tx, companyId, doc.id, `## ${work.title}\n${resolution}\n\n_Answered ${stamp} UTC_`, `Answered: ${work.title}`, actor);
  };
}

export type RecordAnswer = ReturnType<typeof createAnswerRecorder>;
