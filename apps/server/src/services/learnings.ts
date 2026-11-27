import { and, desc, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { supervisorActions, taskActivity, taskInteractions, tasks, type Database } from "@hindsight-os/db";
import type { LearningEvent, LearningEventList } from "@hindsight-os/shared";
import { listAgents } from "../repos/agents";

/** The feed of the Learnings page lists the acts of the job, the requests a person answered and the tasks a person moved. */
export function createLearningsService(deps: { db: Database }) {
  const { db } = deps;

  return {
    async learnings(companyId: string, before: Date | null, limit = 50): Promise<LearningEventList> {
      const take = Math.min(Math.max(1, limit), 200);
      // No sentinel date: Postgres refuses the far future, so a missing `before` simply adds no condition.
      const beforeIso = before ? before.toISOString() : null;
      const olderThan = (column: unknown) => (beforeIso ? sql`${column} < ${beforeIso}::timestamptz` : sql`true`);
      const agentRows = await listAgents(db, companyId);
      const byId = new Map(agentRows.map((a) => [a.id, a]));
      const [actionRows, decisionRows, workRows, taskRows] = await Promise.all([
        db.select().from(supervisorActions).where(and(eq(supervisorActions.companyId, companyId), ne(supervisorActions.action, "paged"), olderThan(supervisorActions.createdAt))).orderBy(desc(supervisorActions.createdAt)).limit(take),
        // Task 3.18: a person answered a request on a task.
        db
          .select()
          .from(taskInteractions)
          .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.resolvedByKind, "user"), isNotNull(taskInteractions.resolvedAt), olderThan(taskInteractions.resolvedAt)))
          .orderBy(desc(taskInteractions.resolvedAt))
          .limit(take),
        // A person moved a task to a stage, or marked a task of a work product done.
        db
          .select({ id: taskActivity.id, taskId: taskActivity.taskId, kind: taskActivity.kind, data: taskActivity.data, createdAt: taskActivity.createdAt })
          .from(taskActivity)
          .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
          .where(
            and(
              eq(taskActivity.companyId, companyId),
              eq(taskActivity.actorKind, "user"),
              or(eq(taskActivity.kind, "transitioned"), and(eq(taskActivity.kind, "status_changed"), sql`${taskActivity.data}->>'after' = 'done'`, isNotNull(tasks.workProductId))),
              olderThan(taskActivity.createdAt),
            ),
          )
          .orderBy(desc(taskActivity.createdAt))
          .limit(take),
        db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(eq(tasks.companyId, companyId)),
      ]);
      const identifiers = new Map(taskRows.map((t) => [t.id, t.identifier]));
      const taskHref = (id: string | null) => (id && identifiers.get(id) ? `tasks/${identifiers.get(id)}` : null);
      const agentNamed = (id: string) => byId.get(id)?.name ?? "an agent";
      const items: LearningEvent[] = [
        ...actionRows.map((a) => ({ id: a.id, at: a.createdAt.toISOString(), kind: "system_action" as const, params: { action: a.action, cause: a.cause, ...(a.taskId && identifiers.get(a.taskId) ? { task: identifiers.get(a.taskId)! } : {}), ...a.params }, text: null, taskId: a.taskId, agentId: a.agentId, href: taskHref(a.taskId) })),
        ...decisionRows.map((d) => ({ id: d.id, at: (d.resolvedAt ?? d.createdAt).toISOString(), kind: "decision_answered" as const, params: { raisedBy: d.requestedByAgentId ? agentNamed(d.requestedByAgentId) : "operator", ...(identifiers.get(d.taskId) ? { task: identifiers.get(d.taskId)! } : {}) }, text: d.title, taskId: d.taskId, agentId: d.requestedByAgentId, href: taskHref(d.taskId) })),
        ...workRows.map((w) => ({ id: w.id, at: w.createdAt.toISOString(), kind: w.kind === "transitioned" ? ("task_transition" as const) : ("deliverable_done" as const), params: { ...(typeof w.data.toStage === "string" ? { to: w.data.toStage } : {}), ...(typeof w.data.fromStage === "string" ? { from: w.data.fromStage } : {}), ...(identifiers.get(w.taskId) ? { task: identifiers.get(w.taskId)! } : {}) }, text: typeof w.data.note === "string" && w.data.note !== "" ? w.data.note : null, taskId: w.taskId, agentId: null, href: taskHref(w.taskId) })),
      ].sort((a, b) => b.at.localeCompare(a.at));
      const page = items.slice(0, take);
      return { items: page, nextBefore: items.length > take ? page.at(-1)!.at : null };
    },
  };
}
export type LearningsService = ReturnType<typeof createLearningsService>;
