import { feedbackDecisions, newId, type Executor } from "@hindsight-os/db";
import type { ReadNote } from "./person-notes";

export async function bindFeedback(db: Executor, note: ReadNote, taskId: string) {
  await db
    .insert(feedbackDecisions)
    .values({
      id: newId(),
      sourceId: note.sourceId,
      companyId: note.companyId,
      teamId: note.teamId,
      functionId: note.businessFunctionId,
      taskId,
    })
    .onConflictDoNothing({ target: [feedbackDecisions.companyId, feedbackDecisions.sourceId] });
}
