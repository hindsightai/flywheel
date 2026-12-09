import {
  agentWakeupRequests, requestThreadAttempts, requestThreadCommands, requestThreadMessages,
  requestThreads, runs, taskInteractions, tasks, type Tx,
} from "@hindsight-os/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

/** A conversation run and a feedback task may both carry the same user message. Read its durable decision receipt. */
export async function replyEffectForRun(
  tx: Tx, companyId: string, runId: string, fn: { id: string; teamId: string }, effectKind: string,
) {
  const [origin] = await tx.select({ wake: agentWakeupRequests.payload, note: tasks.noteSourceId }).from(runs)
    .leftJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
    .leftJoin(tasks, eq(tasks.id, runs.taskId))
    .where(and(eq(runs.companyId, companyId), eq(runs.id, runId)));
  if (!origin) return null;
  const delivered = origin.wake?.requestThreadReplies;
  const deliveredIds = Array.isArray(delivered) ? delivered.flatMap(reply =>
    typeof reply?.messageId === "string" ? [reply.messageId as string] : []) : [];
  const ids = [...deliveredIds];
  if (origin.note?.startsWith("inbox:")) ids.push(origin.note.slice("inbox:".length));
  if (!ids.length) return null;

  const key = effectKind + ":" + fn.id;
  const replies = await tx.select({
    messageId: requestThreadMessages.id, deliveryKey: requestThreadCommands.deliveryKey, threadId: requestThreads.id,
    handled: sql<boolean>`coalesce(${requestThreadCommands.result}->'effects' ? ${key}, false)`,
    interactionId: sql<string | null>`${requestThreadCommands.result}->'effects'->>${key}`,
    sourceFunction: tasks.businessFunctionId, teamId: requestThreads.teamId, prior: taskInteractions,
  }).from(requestThreadMessages)
    .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .innerJoin(requestThreadCommands, and(eq(requestThreadCommands.companyId, companyId),
      eq(requestThreadCommands.deliveryKey, requestThreadMessages.deliveryKey)))
    .leftJoin(tasks, eq(tasks.id, requestThreads.sourceTaskId))
    .leftJoin(requestThreadAttempts, sql`${requestThreadAttempts.id}::text = ${requestThreadCommands.result}->>'attemptId'`)
    .leftJoin(taskInteractions, and(eq(requestThreadAttempts.sourceKind, "interaction"), eq(taskInteractions.companyId, companyId),
      sql`${taskInteractions.id}::text = ${requestThreadAttempts.sourceId}`))
    .where(and(eq(requestThreadMessages.companyId, companyId), inArray(requestThreadMessages.id, ids)))
    .orderBy(desc(requestThreadMessages.sequence));
  const scoped = replies.filter(row => row.sourceFunction ? row.sourceFunction === fn.id : row.teamId === fn.teamId);
  const revision = scoped.find(row => {
    const effect = row.prior?.payload.effect as { kind?: string; businessFunctionId?: string } | undefined;
    return effect?.kind === effectKind && effect.businessFunctionId === fn.id;
  });
  const reply = revision ?? scoped[0];
  if (!reply) return null;
  return {
    deliveryKey: reply.deliveryKey, key, threadId: reply.threadId, proposal: revision?.prior,
    handled: reply.handled, interactionId: reply.interactionId, delivered: deliveredIds.includes(reply.messageId),
  };
}

/** The function lock serializes this decision. Merge other effects on the same command atomically. */
export async function recordReplyEffect(
  tx: Tx, companyId: string, reply: { deliveryKey: string; key: string }, interactionId: string | null,
) {
  await tx.update(requestThreadCommands).set({
    result: sql`jsonb_set(${requestThreadCommands.result}, '{effects}',
      coalesce(${requestThreadCommands.result}->'effects', '{}'::jsonb) || jsonb_build_object(${reply.key}::text, ${interactionId}::text))`,
  }).where(and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.deliveryKey, reply.deliveryKey)));
}
