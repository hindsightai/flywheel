import { documents, functionMilestones, inboxFeedbackReceipts, taskActivity, taskInteractions, tasks, type Executor } from "@hindsightai/db";
import { and, eq, sql } from "drizzle-orm";

/** A question that did not stop its task. It stays open for the boss after the task is done. */
export const outlivesItsTaskSql = sql`(${taskInteractions.kind} = 'questions' and coalesce(${taskInteractions.payload}->>'blocksTask','true') = 'false')`;

// Explicit feedback invitations last only for the work they discuss. An ordinary question
// can be answered after completion even if the author chose to keep working.
const endsOnCompletion = sql`(not ${outlivesItsTaskSql} or ${taskInteractions.payload}->'feedback' is not null)`;

// Both the thread and the feedback list must agree with task closure, even after a reopen.
export const feedbackEndedAt = sql<string | null>`coalesce(
  (select min(a.created_at) from ${taskActivity} a
   where a.task_id = ${tasks.id} and a.kind = 'status_changed' and a.created_at >= ${taskInteractions.createdAt}
     and (a.data->>'after' = 'cancelled' or (a.data->>'after' = 'done' and ${endsOnCompletion}))),
  case when ${tasks.status} = 'cancelled' or (${tasks.status} = 'done' and ${endsOnCompletion})
    then coalesce(${tasks.completedAt}, ${tasks.updatedAt}) end
)`;

/** Apply the feedback window and the reader's receipt before offering a conversation action. */
export async function requestFeedbackState(tx: Executor, companyId: string, userId: string, interactionId: string) {
  const [found] = await tx.select({ handled: sql<boolean>`exists (
      select 1 from ${inboxFeedbackReceipts}
      where ${inboxFeedbackReceipts.requestId} = ${taskInteractions.id} and ${inboxFeedbackReceipts.userId} = ${userId}
    )`, open: sql<boolean>`${feedbackEndedAt} is null
    and not exists (
      select 1 from ${functionMilestones} where ${functionMilestones.businessFunctionId} = ${tasks.businessFunctionId}
        and ${functionMilestones.key} = ${taskInteractions.payload}->'feedback'->>'untilMilestone' and ${functionMilestones.reachedAt} is not null
    )
    and (
      ${taskInteractions.payload}->'feedback'->'revision' is null or exists (
        select 1 from ${documents} where ${documents.companyId} = ${tasks.companyId}
          and ${documents.id}::text = ${taskInteractions.payload}->'feedback'->'revision'->>'documentId'
          and ${documents.currentRevisionId}::text = ${taskInteractions.payload}->'feedback'->'revision'->>'revisionId'
      )
    )
    and coalesce((${taskInteractions.payload}->'feedback'->>'closesAt')::timestamptz > now(), true)` })
    .from(taskInteractions).innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, interactionId)));
  return found?.handled ? "handled" : found?.open ? "open" : "expired";
}

export async function isRequestFeedbackOpen(tx: Executor, companyId: string, userId: string, interactionId: string) {
  return await requestFeedbackState(tx, companyId, userId, interactionId) === "open";
}
