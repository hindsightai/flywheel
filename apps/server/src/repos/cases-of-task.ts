import { and, eq, inArray, isNotNull, isNull, not, or, sql } from "drizzle-orm";
import { approvals, caseEvents, caseTaskLinks, cases, runs, type Executor } from "@hindsight-os/db";

/** One open work item, as the wake payload and the resolve name it. */
export interface OpenCaseOfTask {
  id: string;
  identifier: string;
  title: string;
}

/**
 * The open first-work items this task does: a solution's BEGINS lines.
 *
 * A BEGINS work item has the shape the solution writes and nothing else writes. It is under a function. It is in no
 * pipeline, so no stage moves it. It has no type, so it is not a deliverable. It asks nobody, so no answer closes
 * it. Only a `work` link counts. A pipeline work item is left out: its stage automation made the task, and the
 * stage moves the work item on.
 */
export async function openWorkItemsOfTask(db: Executor, companyId: string, taskId: string): Promise<Array<OpenCaseOfTask & { businessFunctionId: string }>> {
  const rows = await db
    .select({ id: cases.id, identifier: cases.identifier, title: cases.title, businessFunctionId: cases.businessFunctionId })
    .from(caseTaskLinks)
    .innerJoin(cases, eq(cases.id, caseTaskLinks.caseId))
    .where(
      and(
        eq(caseTaskLinks.taskId, taskId),
        eq(caseTaskLinks.role, "work"),
        eq(cases.companyId, companyId),
        eq(cases.status, "open"),
        isNotNull(cases.businessFunctionId),
        isNull(cases.pipelineId),
        isNull(cases.deliverableTypeId),
        isNull(cases.asks),
      ),
    )
    .orderBy(cases.createdAt);
  return rows.map((row) => ({ ...row, businessFunctionId: row.businessFunctionId! }));
}

/**
 * The open deliverables that came from this task.
 *
 * Two ways count. The deliverable is linked to the task, in any role. Or the agent filed it during one of its runs
 * on the task: the `created` event names the agent and carries the run id. The run id is exact, so a second run
 * of the same agent on another task at the same time does not count.
 *
 * A deliverable held by a pending publish approval is left out. It waits on the person, not on the filer.
 */
export async function openDeliverablesOfTask(db: Executor, companyId: string, taskId: string, agentId: string): Promise<OpenCaseOfTask[]> {
  const runIds = (await db.select({ id: runs.id }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId), eq(runs.agentId, agentId)))).map((r) => r.id);
  const linked = db.select({ caseId: caseTaskLinks.caseId }).from(caseTaskLinks).where(eq(caseTaskLinks.taskId, taskId));
  const filed =
    runIds.length > 0
      ? db
          .select({ caseId: caseEvents.caseId })
          .from(caseEvents)
          .where(and(eq(caseEvents.companyId, companyId), eq(caseEvents.kind, "created"), eq(caseEvents.actorKind, "agent"), eq(caseEvents.actorId, agentId), inArray(sql`${caseEvents.data}->>'runId'`, runIds)))
      : null;
  const fromTask = filed ? or(inArray(cases.id, linked), inArray(cases.id, filed)) : inArray(cases.id, linked);
  // A deliverable that already waits on the person has nothing for the filer to do. Waking it would cost a run.
  const waitsOnThePerson = sql`exists (select 1 from ${approvals} where ${approvals.companyId} = ${companyId} and ${approvals.status} = 'pending' and ${approvals.effect}->>'kind' = 'publish_deliverable' and ${approvals.effect}->>'caseId' = ${cases.id}::text)`;
  return db
    .select({ id: cases.id, identifier: cases.identifier, title: cases.title })
    .from(cases)
    .where(and(eq(cases.companyId, companyId), eq(cases.status, "open"), isNotNull(cases.deliverableTypeId), fromTask, not(waitsOnThePerson)))
    .orderBy(cases.createdAt);
}
