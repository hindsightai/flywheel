import { documents, functionMilestones, inboxFeedbackReceipts, taskActivity, taskInteractions, tasks, type Executor } from "@hindsight-os/db";
import { and, eq, sql } from "drizzle-orm";

/** Apply the feedback window and the reader's receipt before offering a conversation action. */
export async function requestFeedbackState(tx: Executor, companyId: string, userId: string, interactionId: string) {
  const [found] = await tx.select({ handled: sql<boolean>`exists (
      select 1 from ${inboxFeedbackReceipts}
      where ${inboxFeedbackReceipts.requestId} = ${taskInteractions.id} and ${inboxFeedbackReceipts.userId} = ${userId}
    )`, open: sql<boolean>`${tasks.status} not in ('done','cancelled')
    and not exists (
      select 1 from ${taskActivity} where ${taskActivity.taskId} = ${tasks.id} and ${taskActivity.kind} = 'status_changed'
        and ${taskActivity.data}->>'after' in ('done','cancelled') and ${taskActivity.createdAt} >= ${taskInteractions.createdAt}
    )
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
