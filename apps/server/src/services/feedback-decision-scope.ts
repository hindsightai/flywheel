import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type {
  documents} from "@hindsight-os/db";
import {
  agents,
  businessFunctions,
  deliverableTypes,
  feedbackDecisions as bindings,
  pipelines,
  pipelineStages,
  requestReviewObligations,
  requestThreadAttempts,
  requestThreadMessages,
  requestThreadSources,
  requestThreads,
  routines,
  tasks,
  workProductLookbacks,
  workProducts,
  type Executor,
} from "@hindsight-os/db";
import { ForbiddenError } from "../errors";
import type { AgentPrincipal } from "../auth/current-actor";
import { functionIdOfTask, leadOfFunction } from "../repos/function-of-task";
import { mailRecipient } from "../repos/mail-recipient";
import type { ReadNote } from "./person-notes";

export type Lead = AgentPrincipal & { runId: string };
export type Binding = typeof bindings.$inferSelect;
export const denied = () => new ForbiddenError("Only the assigned function lead can read or record this feedback.");

export async function assignment(tx: Executor, p: Lead) {
  if (!p.taskId) throw denied();
  const [task] = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, p.companyId), eq(tasks.id, p.taskId)));
  if (!task || task.assigneeKind !== "agent" || task.assigneeId !== p.agentId || ["cancelled", "done"].includes(task.status))
    throw denied();
  const fn = await functionIdOfTask(tx, p.companyId, task.id);
  if (!fn || (await leadOfFunction(tx, p.companyId, fn)) !== p.agentId) throw denied();
  const [scope] = await tx
    .select()
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, p.companyId), eq(businessFunctions.id, fn)));
  if (!scope) throw denied();
  const stages = await tx
    .select({ id: pipelineStages.id })
    .from(pipelineStages)
    .innerJoin(pipelines, eq(pipelines.id, pipelineStages.pipelineId))
    .where(
      and(
        eq(pipelines.companyId, p.companyId),
        or(
          eq(pipelines.businessFunctionId, fn),
          scope.pipelineId ? eq(pipelines.id, scope.pipelineId) : undefined,
          inArray(
            pipelines.id,
            tx.select({ id: deliverableTypes.pipelineId }).from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, fn)),
          ),
        ),
      ),
    );
  return { task, fn, team: scope.teamId, stageIds: stages.map((s) => s.id) };
}

export async function requireMemoryAssignment(db: Executor, p: Lead) {
  const scope = await assignment(db, p);
  const { task, fn, team } = scope;
  const [bound] = await db
    .select({ id: bindings.id })
    .from(bindings)
    .where(and(eq(bindings.companyId, p.companyId), eq(bindings.taskId, task.id), eq(bindings.functionId, fn), eq(bindings.teamId, team)))
    .limit(1);
  if (bound || task.noteSourceId) return scope;
  const [review] = await db
    .select({ id: workProductLookbacks.workProductId })
    .from(workProductLookbacks)
    .where(
      and(
        eq(workProductLookbacks.companyId, p.companyId),
        eq(workProductLookbacks.leadTaskId, task.id),
        eq(workProductLookbacks.businessFunctionId, fn),
        eq(workProductLookbacks.teamId, team),
        isNull(workProductLookbacks.retiredReason),
      ),
    );
  if (!review) throw denied();
  return scope;
}

export async function allowedDocument(tx: Executor, b: Pick<Binding, "companyId" | "functionId" | "teamId">, doc: typeof documents.$inferSelect) {
  if (doc.companyId !== b.companyId || doc.sourceTrust) return false;
  const owner = doc.ownerId;
  switch (doc.ownerKind) {
    case "task": {
      const [task] = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(
          and(eq(tasks.id, owner), eq(tasks.businessFunctionId, b.functionId), isNull(tasks.conversationAgentId), isNull(mailRecipient)),
        );
      return !!task;
    }
    case "work_product":
      return !!(
        await tx
          .select({ id: workProducts.id })
          .from(workProducts)
          .where(and(eq(workProducts.id, owner), eq(workProducts.businessFunctionId, b.functionId)))
      )[0];
    case "agent":
      return !!(
        await tx
          .select({ id: agents.id })
          .from(agents)
          .where(
            and(
              eq(agents.id, owner),
              eq(agents.teamId, b.teamId),
              or(eq(agents.businessFunctionId, b.functionId), isNull(agents.businessFunctionId)),
            ),
          )
      )[0];
    case "routine":
      return !!(
        await tx
          .select({ id: routines.id })
          .from(routines)
          .where(and(eq(routines.id, owner), eq(routines.businessFunctionId, b.functionId)))
      )[0];
    case "pipeline":
      return !!(
        await tx
          .select({ id: pipelines.id })
          .from(pipelines)
          .where(
            and(
              eq(pipelines.id, owner),
              or(
                eq(pipelines.businessFunctionId, b.functionId),
                inArray(
                  pipelines.id,
                  tx.select({ id: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, b.functionId)),
                ),
                inArray(
                  pipelines.id,
                  tx
                    .select({ id: deliverableTypes.pipelineId })
                    .from(deliverableTypes)
                    .where(eq(deliverableTypes.businessFunctionId, b.functionId)),
                ),
              ),
            ),
          )
      )[0];
    default:
      return false;
  }
}

export async function shareableNote(tx: Executor, note: ReadNote) {
  if (note.taskId) {
    const [task] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.companyId, note.companyId), eq(tasks.id, note.taskId), isNull(tasks.conversationAgentId), isNull(mailRecipient)));
    if (!task) return false;
  }
  if (note.interactionId) {
    const [hidden] = await tx
      .select({ id: requestThreads.id })
      .from(requestThreads)
      .where(
        and(
          eq(requestThreads.companyId, note.companyId),
          or(
            inArray(
              requestThreads.id,
              tx
                .select({ id: requestThreadSources.threadId })
                .from(requestThreadSources)
                .where(and(eq(requestThreadSources.sourceKind, "interaction"), eq(requestThreadSources.sourceId, note.interactionId))),
            ),
            inArray(
              requestThreads.id,
              tx
                .select({ id: requestThreadAttempts.threadId })
                .from(requestThreadAttempts)
                .where(and(eq(requestThreadAttempts.sourceKind, "interaction"), eq(requestThreadAttempts.sourceId, note.interactionId))),
            ),
            inArray(
              requestThreads.id,
              tx
                .select({ id: requestReviewObligations.threadId })
                .from(requestReviewObligations)
                .where(eq(requestReviewObligations.interactionId, note.interactionId)),
            ),
          ),
          sql`(${requestThreads.recipientUserId} is not null or ${requestThreads.teamId} is distinct from ${note.teamId} or ${requestThreads.readCapability} not in ('company:read','decisions:answer','approvals:decide','tasks:write'))`,
        ),
      )
      .limit(1);
    if (hidden) return false;
  }
  if (note.sourceId.startsWith("inbox:")) {
    const [thread] = await tx
      .select({ id: requestThreads.id })
      .from(requestThreads)
      .innerJoin(requestThreadMessages, eq(requestThreads.id, requestThreadMessages.threadId))
      .where(
        and(
          eq(requestThreads.companyId, note.companyId),
          eq(requestThreadMessages.id, note.sourceId.slice(6)),
          eq(requestThreads.teamId, note.teamId),
          isNull(requestThreads.recipientUserId),
          inArray(requestThreads.readCapability, ["company:read", "decisions:answer", "approvals:decide", "tasks:write"]),
        ),
      );
    return !!thread;
  }
  return !!note.taskId;
}
