import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { agentActionAudit, agentPermissionChanges, agents, companyNotes, newId, runs, taskActivity, taskInteractions, tasks, users, type Database } from "@hindsight-os/db";
import { onBehalfOfRun, type AgentAction, type AgentActionOnBehalfOf, type AgentActionResultFilter, type RunTaskIds, type RunTaskTouchKind, type TimelineEntry, type WakeReason } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { originOfTask } from "./task-origin";

export interface AgentActionFilters {
  result: AgentActionResultFilter;
  agentId?: string | undefined;
  taskId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export interface AuditServiceDeps {
  db: Database;
  now?: () => Date;
}

/**
 * A CSV cell, safe in a spreadsheet.
 *
 * Quoting is the easy half. The half people miss: a cell beginning `=`, `+`, `-`, `@`, a tab or a carriage
 * return is a *formula* to Excel, Numbers and Sheets, and `=HYPERLINK("http://evil","click")` in an export
 * somebody opens is a working attack delivered by the product's own download button. A leading apostrophe
 * makes every spreadsheet treat it as text.
 */
export function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const defused = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${defused.replace(/"/g, '""')}"`;
}

export function csvRow(values: readonly unknown[]): string {
  return values.map(csvCell).join(",");
}

export function createAuditService(deps: AuditServiceDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  return {
    /**
     * What agents did, newest first, optionally only the refusals.
     *
     * The refusals filter is the reason this endpoint is interesting: an agent repeatedly trying something
     * it is not allowed to do is the signal, and a log where it sits among ten thousand successes hides it.
     */
    async agentActions(companyId: string, options: AgentActionFilters & { limit: number; cursor?: string | undefined }): Promise<{ items: AgentAction[]; nextCursor: string | null }> {
      await requireCompany(companyId);
      const conditions = [eq(agentActionAudit.companyId, companyId)];
      if (options.result === "allowed") conditions.push(eq(agentActionAudit.result, "allowed"));
      if (options.result === "refused") conditions.push(ne(agentActionAudit.result, "allowed"));
      if (options.cursor) conditions.push(lt(agentActionAudit.createdAt, new Date(options.cursor)));
      if (options.agentId) conditions.push(eq(agentActionAudit.agentId, options.agentId));
      if (options.taskId) conditions.push(eq(agentActionAudit.taskId, options.taskId));
      if (options.from) conditions.push(gte(agentActionAudit.createdAt, new Date(options.from)));
      if (options.to) conditions.push(lt(agentActionAudit.createdAt, new Date(options.to)));
      const rows = await db
        .select({ audit: agentActionAudit, agentName: agents.name, taskIdentifier: tasks.identifier, runTaskId: runs.taskId, wake: runs.invocationSource })
        .from(agentActionAudit)
        .innerJoin(agents, eq(agents.id, agentActionAudit.agentId))
        .leftJoin(tasks, eq(tasks.id, agentActionAudit.taskId))
        .leftJoin(runs, eq(runs.id, agentActionAudit.runId))
        .where(and(...conditions))
        .orderBy(desc(agentActionAudit.createdAt))
        .limit(options.limit + 1);
      const page = rows.slice(0, options.limit);
      // One origin walk per task on the page, not per row: a run writes many rows on the same task.
      const origins = new Map<string, Promise<AgentActionOnBehalfOf | null>>();
      const onBehalfOf = (taskId: string | null, wake: WakeReason | null): Promise<AgentActionOnBehalfOf | null> => {
        if (!taskId) return Promise.resolve(onBehalfOfRun(null, false, wake));
        let found = origins.get(taskId);
        if (!found) {
          found = originOfTask(db, companyId, taskId).then((origin) => onBehalfOfRun(origin, true, wake));
          origins.set(taskId, found);
        }
        return found;
      };
      const behalf = await Promise.all(page.map(({ audit, runTaskId, wake }) => onBehalfOf(audit.taskId ?? runTaskId, wake)));
      return {
        items: page.map(({ audit, agentName, taskIdentifier }, index) => ({
          id: audit.id,
          agentId: audit.agentId,
          agentName,
          action: audit.action,
          status: audit.status,
          result: audit.result,
          runId: audit.runId,
          taskId: audit.taskId,
          taskIdentifier,
          onBehalfOf: behalf[index] ?? null,
          createdAt: audit.createdAt.toISOString(),
        })),
        nextCursor: rows.length > options.limit ? (page[page.length - 1]?.audit.createdAt.toISOString() ?? null) : null,
      };
    },

    /** The same rows as a spreadsheet, every cell defused. Streamed as one string: an audit page is bounded. */
    async agentActionsCsv(companyId: string): Promise<string> {
      const { items } = await this.agentActions(companyId, { result: "all", limit: 10_000 });
      const header = csvRow(["when", "agent", "action", "result", "status", "task", "run"]);
      const body = items.map((item) => csvRow([item.createdAt, item.agentName, item.action, item.result, item.status, item.taskIdentifier, item.runId]));
      return [header, ...body].join("\n");
    },

    /**
     * One chronological feed across tasks, runs, requests to approve and agents.
     *
     * Four queries unioned in memory rather than one SQL union, and that is a deliberate trade: the shapes
     * have nothing in common but a timestamp, and a SQL union over four unrelated tables is a query nobody
     * can read or index. Each query is bounded by the page size, so the work is four small index scans.
     */
    async timeline(companyId: string, options: { limit: number; cursor?: string | undefined }): Promise<{ items: TimelineEntry[]; nextCursor: string | null }> {
      await requireCompany(companyId);
      const before = options.cursor ? new Date(options.cursor) : null;
      const cap = options.limit + 1;

      const activityRows = await db
        .select({ activity: taskActivity, identifier: tasks.identifier, title: tasks.title })
        .from(taskActivity)
        .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
        .where(and(eq(taskActivity.companyId, companyId), ...(before ? [lt(taskActivity.createdAt, before)] : [])))
        .orderBy(desc(taskActivity.createdAt))
        .limit(cap);

      const runRows = await db
        .select({ run: runs, agentName: agents.name, identifier: tasks.identifier })
        .from(runs)
        .leftJoin(agents, eq(agents.id, runs.agentId))
        .leftJoin(tasks, eq(tasks.id, runs.taskId))
        .where(and(eq(runs.companyId, companyId), ...(before ? [lt(runs.createdAt, before)] : [])))
        .orderBy(desc(runs.createdAt))
        .limit(cap);

      // Task 3.18: a request to approve is an `approve` request on a task.
      const approvalRows = await db
        .select({ request: taskInteractions, identifier: tasks.identifier })
        .from(taskInteractions)
        .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
        .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"), ...(before ? [lt(taskInteractions.createdAt, before)] : [])))
        .orderBy(desc(taskInteractions.createdAt))
        .limit(cap);

      const agentRows = await db
        .select({ agent: agents })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), ...(before ? [lt(agents.createdAt, before)] : [])))
        .orderBy(desc(agents.createdAt))
        .limit(cap);

      const noteRows = await db
        .select({ note: companyNotes, authorName: users.displayName })
        .from(companyNotes)
        .leftJoin(users, eq(users.id, companyNotes.authorUserId))
        .where(and(eq(companyNotes.companyId, companyId), ...(before ? [lt(companyNotes.createdAt, before)] : [])))
        .orderBy(desc(companyNotes.createdAt))
        .limit(cap);

      const permissionRows = await db
        .select({ change: agentPermissionChanges, agentName: agents.name, userName: users.displayName })
        .from(agentPermissionChanges)
        .innerJoin(agents, eq(agents.id, agentPermissionChanges.agentId))
        .leftJoin(users, eq(users.id, agentPermissionChanges.changedByUserId))
        .where(and(eq(agentPermissionChanges.companyId, companyId), ...(before ? [lt(agentPermissionChanges.createdAt, before)] : [])))
        .orderBy(desc(agentPermissionChanges.createdAt))
        .limit(cap);

      const entries: TimelineEntry[] = [
        ...activityRows.map(({ activity, identifier, title }) => ({
          kind: "task" as const,
          id: activity.id,
          at: activity.createdAt.toISOString(),
          summary: `${identifier} ${activity.kind}: ${title}`,
          actorName: null,
          href: `tasks/${identifier}`,
        })),
        ...runRows.map(({ run, agentName, identifier }) => ({
          kind: "run" as const,
          id: run.id,
          at: run.createdAt.toISOString(),
          summary: `run ${run.status}${identifier ? ` on ${identifier}` : ""}`,
          actorName: agentName,
          href: identifier ? `tasks/${identifier}` : "activity",
        })),
        ...approvalRows.map(({ request, identifier }) => ({
          kind: "approval" as const,
          id: request.id,
          at: request.createdAt.toISOString(),
          summary: `${request.status}: ${request.title}`,
          actorName: null,
          href: `tasks/${identifier}`,
        })),
        ...agentRows.map(({ agent }) => ({
          kind: "agent" as const,
          id: agent.id,
          at: agent.createdAt.toISOString(),
          summary: `${agent.name} hired as ${agent.title}`,
          actorName: agent.name,
          href: `agents/${agent.id}`,
        })),
        ...permissionRows.map(({ change, agentName, userName }) => ({
          kind: "permission" as const,
          id: change.id,
          at: change.createdAt.toISOString(),
          summary: change.allowed ? `${agentName} can assign tasks` : `${agentName} can no longer assign tasks`,
          actorName: userName,
          href: `agents/${change.agentId}`,
        })),
        ...noteRows.map(({ note, authorName }) => ({
          kind: "note" as const,
          id: note.id,
          at: note.createdAt.toISOString(),
          summary: note.body,
          actorName: authorName,
          href: null,
        })),
      ].sort((a, b) => b.at.localeCompare(a.at));

      const page = entries.slice(0, options.limit);
      return { items: page, nextCursor: entries.length > options.limit ? (page[page.length - 1]?.at ?? null) : null };
    },

    /**
     * An operator's own note on the company's feed.
     *
     * In `company_notes`, not in either log beside it: task activity requires a task and a note about the
     * company is not about one, and the agent audit requires an agent where the author here is a person.
     */
    async note(companyId: string, body: string, userId: string): Promise<TimelineEntry> {
      await requireCompany(companyId);
      const id = newId();
      const [row] = await db.insert(companyNotes).values({ id, companyId, authorUserId: userId, body }).returning();
      if (!row) throw new Error("the note vanished after insert");
      return { kind: "note", id, at: row.createdAt.toISOString(), summary: row.body, actorName: null, href: null };
    },

    /**
     * Which tasks a run touched, in this order: its own task, the tasks it created, then the tasks it changed or
     * commented on. The audit gives the changes and the comments. Only an allowed write that names a task in its
     * path counts, because a write without one records the run's own task.
     */
    async tasksForRun(companyId: string, runId: string): Promise<RunTaskIds> {
      const rows = await db
        .select({ taskId: runs.taskId })
        .from(runs)
        .where(and(eq(runs.companyId, companyId), eq(runs.id, runId)));
      if (rows.length === 0) throw new NotFoundError("Run not found", { runId });
      const touches = new Map<string, RunTaskTouchKind[]>();
      const add = (taskId: string, kind: RunTaskTouchKind) => {
        const kinds = touches.get(taskId) ?? [];
        if (!kinds.includes(kind)) kinds.push(kind);
        touches.set(taskId, kinds);
      };
      for (const row of rows) if (row.taskId) add(row.taskId, "worked");
      const created = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), eq(tasks.createdByRunId, runId)))
        .orderBy(asc(tasks.createdAt), asc(tasks.id));
      for (const row of created) add(row.id, "created");
      const writes = await db
        .select({ taskId: agentActionAudit.taskId, action: agentActionAudit.action })
        .from(agentActionAudit)
        .where(and(eq(agentActionAudit.companyId, companyId), eq(agentActionAudit.runId, runId), eq(agentActionAudit.result, "allowed")))
        .orderBy(asc(agentActionAudit.createdAt), asc(agentActionAudit.id));
      for (const write of writes) {
        if (!write.taskId || !write.action.includes("/tasks/{id}")) continue;
        add(write.taskId, write.action.endsWith("/comments") ? "commented" : "changed");
      }
      // The run's own task is there to work on. A change to it is part of that work.
      for (const [taskId, kinds] of touches) if (kinds.includes("worked")) touches.set(taskId, ["worked"]);
      const list = [...touches].map(([taskId, kinds]) => ({ taskId, kinds }));
      return { taskIds: list.map((touch) => touch.taskId), touches: list };
    },
  };
}

export type AuditService = ReturnType<typeof createAuditService>;
