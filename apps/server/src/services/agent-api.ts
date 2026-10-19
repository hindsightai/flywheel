import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, AgentInbox, AgentMe, QueuedComment, QueuedCommentCreate, Task, TaskCheckout, TaskComment } from "@hindsight-os/shared";
import type { Principal } from "../auth/current-actor";
import { toActor } from "../db/actors";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { deleteCheckout, findCheckout, lockCheckout, toTaskCheckout, tryInsertCheckout, updateCheckoutRun } from "../repos/checkouts";
import { discardQueued, insertQueuedComment, listQueuedForTask, markDelivered, nextPosition, setPositions, toQueuedComment } from "../repos/queued-comments";
import { findRunById, findRunningRunForTask } from "../repos/runs";
import { insertActivity } from "../repos/task-activity";
import { listOpenBlockersForTask } from "../repos/task-relations";
import { countOpenChildren, findTask, listAssignedTasksForAgent, toTask, toTaskSummary, updateTask, type TaskChanges } from "../repos/tasks";
import type { RunService } from "../runtime/runs";
import type { BlockerService } from "./blockers";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

type AgentPrincipal = Extract<Principal, { kind: "agent" }>;

export interface AgentApiServiceDeps {
  db: Database;
  log: Logger;
  tasks: TaskService;
  runs: RunService;
  wakes: WakeService;
  blockers: BlockerService;
}

/** The agent's own views, plus the task lock (checkout, release, force-release) and the operator's queued comments. */
export function createAgentApiService(deps: AgentApiServiceDeps) {
  const { db } = deps;
  return {
    async me(p: AgentPrincipal): Promise<AgentMe> {
      const agent = await findAgent(db, p.companyId, p.agentId);
      if (!agent) throw new NotFoundError("Agent not found", { agentId: p.agentId });
      return { id: agent.id, companyId: agent.companyId, slug: agent.slug, name: agent.name, title: agent.title, charter: agent.charter, status: agent.status, runId: p.runId, taskId: p.taskId, claims: p.claims };
    },
    /** Paperclip inbox-lite: assigned, status in (todo, in_progress), newest first; `blocked` has no status here, the reason carries it. */
    async inbox(p: AgentPrincipal): Promise<AgentInbox> {
      const rows = await listAssignedTasksForAgent(db, p.companyId, p.agentId, ["in_progress", "todo"]);
      const items: AgentInbox["items"] = [];
      for (const row of rows) {
        const [openChildren, blockers, checkout] = await Promise.all([countOpenChildren(db, p.companyId, row.id), listOpenBlockersForTask(db, p.companyId, row.id), findCheckout(db, row.id)]);
        const task = toTaskSummary(row);
        items.push({
          task,
          blockedReason: task.blockedReason,
          checkedOutByMe: checkout?.agentId === p.agentId,
          openChildren,
          openBlockers: blockers.map((b) => b.identifier),
        });
      }
      return { items };
    },

    /**
     * Paperclip's checkout (services/issues.ts:11657-11911) as one transaction: the caller must be bound to a running
     * run (401 otherwise, Paperclip's requireAgentRunId), the task must be open, and the task_checkouts primary key is
     * the lock — a second agent's insert conflicts and is answered 409 with who holds it. Checkout assigns the task to
     * the agent and moves it to in_progress; an agent checking itself out inside its own run wakes nobody.
     */
    async checkout(p: AgentPrincipal, taskId: string): Promise<TaskCheckout> {
      if (!p.runId) throw new UnauthorizedError("Checkout needs the run id header (x-hos-run-id)");
      const runId = p.runId;
      return db.transaction(async (tx) => {
        const task = await findTask(tx, p.companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        if (task.status === "done" || task.status === "cancelled") throw new ConflictError(`Task is ${task.status}`, { status: task.status });
        const blockers = await listOpenBlockersForTask(tx, p.companyId, taskId);
        if (blockers.length > 0) throw new ConflictError("Task has unresolved blockers", { unresolvedBlockers: blockers.map((b) => b.identifier) });
        const existing = await lockCheckout(tx, taskId);
        if (existing && existing.agentId !== p.agentId) {
          const holderRun = existing.runId ? await findRunById(tx, existing.runId) : null;
          const stale = !holderRun || !["queued", "running"].includes(holderRun.status);
          if (!stale) throw new ConflictError("Task is checked out by another agent", { checkedOutBy: existing.agentId, runId: existing.runId });
          await deleteCheckout(tx, taskId); // Paperclip's adoptStaleCheckoutRun
        }
        if (existing && existing.agentId === p.agentId) return toTaskCheckout(existing.runId === runId ? existing : ((await updateCheckoutRun(tx, taskId, runId)) ?? existing));
        const row = await tryInsertCheckout(tx, { taskId, companyId: p.companyId, agentId: p.agentId, runId, forced: false });
        if (!row) throw new ConflictError("Task is checked out by another agent", { taskId });
        const actor = { kind: "agent" as const, id: p.agentId };
        await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "checked_out", data: { runId } });
        const before = toActor(task.assigneeKind, task.assigneeId);
        const changes: TaskChanges = {};
        if (!before || before.kind !== "agent" || before.id !== p.agentId) {
          changes.assigneeKind = "agent";
          changes.assigneeId = p.agentId;
          await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "assigned", data: { before, after: actor, runId } });
        }
        if (task.status !== "in_progress") {
          changes.status = "in_progress";
          await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "status_changed", data: { before: task.status, after: "in_progress", runId } });
        }
        if (Object.keys(changes).length > 0) await updateTask(tx, p.companyId, taskId, changes);
        return toTaskCheckout(row);
      });
    },

    /** Paperclip release (services/issues.ts:12066-12121): assignee-only, in_progress → todo, assignee cleared unless terminal. */
    async release(p: AgentPrincipal, taskId: string): Promise<Task> {
      return db.transaction(async (tx) => {
        const task = await findTask(tx, p.companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        const checkout = await lockCheckout(tx, taskId);
        if (checkout && checkout.agentId !== p.agentId) throw new ConflictError("Only the assignee can release the task", { checkedOutBy: checkout.agentId });
        if (task.assigneeKind === "agent" && task.assigneeId !== p.agentId) throw new ConflictError("Only the assignee can release the task", { assignee: task.assigneeId });
        if (task.assigneeKind === "user") throw new ConflictError("The task is assigned to a person; only the operator can reassign it", { assignee: task.assigneeId });
        await deleteCheckout(tx, taskId);
        const terminal = task.status === "done" || task.status === "cancelled";
        const changes: TaskChanges = {};
        if (task.status === "in_progress") changes.status = "todo"; // `blocked` stays blocked: the dependency, not the checkout, holds it
        if (!terminal) {
          changes.assigneeKind = null;
          changes.assigneeId = null;
        }
        const updated = Object.keys(changes).length > 0 ? (await updateTask(tx, p.companyId, taskId, changes))! : task;
        await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "released", data: { runId: p.runId, previousStatus: task.status } });
        return toTask(updated);
      });
    },

    /** Operator only: clears the lock without ownership checks (Paperclip adminForceRelease); optionally the assignee too. */
    async forceRelease(companyId: string, taskId: string, actor: Actor, clearAssignee: boolean): Promise<Task> {
      const { task, cancelRunId } = await db.transaction(async (tx) => {
        const task = await findTask(tx, companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        const previous = await deleteCheckout(tx, taskId);
        let cancelRunId: string | null = null;
        if (previous?.runId) {
          const run = await findRunById(tx, previous.runId);
          if (run && (run.status === "queued" || run.status === "running")) cancelRunId = run.id;
        }
        const updated = clearAssignee && task.assigneeKind ? (await updateTask(tx, companyId, taskId, { assigneeKind: null, assigneeId: null }))! : task;
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: actor.kind, actorId: actor.id, kind: "released", data: { forced: true, previousRunId: previous?.runId ?? null, clearAssignee } });
        if (task.blockedReasonCode === "task_locked" || task.blockedReasonCode === "stranded") await deps.blockers.clear(tx, { companyId, taskId, resolvedBy: "operator" });
        return { task: toTask(updated), cancelRunId };
      });
      // After the commit: the cancel writes its own run row and event, and must never run inside the release's transaction.
      if (cancelRunId) await deps.runs.requestCancel(companyId, cancelRunId, "Task force-released by the operator");
      return task;
    },

    /**
     * Queued comments. Paperclip steers a live session in-process and cannot with `claude -p`/`codex exec`, so here:
     * no active run → post as a plain comment (delivered now); active run + steer → queued, delivered in the next run's
     * prompt; active run + interrupt → queued, the run is cancelled, and the successor run carries the queue
     * (Paperclip's interrupt route: cancelRun then resumeQueuedCommentInterrupt).
     */
    async queueComment(companyId: string, taskId: string, actor: Actor, input: QueuedCommentCreate): Promise<QueuedComment> {
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      const active = await findRunningRunForTask(db, companyId, taskId);
      if (!active) {
        const comment = await deps.tasks.addComment(companyId, taskId, { body: input.body }, actor);
        return { id: comment.id, taskId, author: comment.author, body: comment.body, mode: input.mode, position: 0, status: "delivered", deliveredRunId: null, createdAt: comment.createdAt };
      }
      const row = await db.transaction(async (tx) => {
        const inserted = await insertQueuedComment(tx, { id: newId(), companyId, taskId, authorKind: actor.kind, authorId: actor.id, body: input.body, mode: input.mode, position: await nextPosition(tx, taskId) });
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: actor.kind, actorId: actor.id, kind: "comment_queued", data: { queuedCommentId: inserted.id, mode: input.mode, runId: active.id } });
        return inserted;
      });
      if (input.mode === "interrupt") {
        await deps.runs.requestCancel(companyId, active.id, "Interrupted to deliver a queued comment");
        await deps.wakes.enqueue(null, { companyId, agentId: active.agentId, taskId, reason: "commented", detail: `interrupt:${row.id}`, requestedBy: actor, payload: { queuedCommentIds: [row.id], interrupt: true } });
      }
      return toQueuedComment(row);
    },
    async listQueued(companyId: string, taskId: string) {
      return { items: (await listQueuedForTask(db, companyId, taskId, ["queued", "delivered"])).map(toQueuedComment) };
    },
    async reorderQueued(companyId: string, taskId: string, orderedIds: string[]): Promise<void> {
      const queued = await listQueuedForTask(db, companyId, taskId);
      const known = new Set(queued.map((q) => q.id));
      if (orderedIds.length !== known.size || !orderedIds.every((id) => known.has(id))) throw new ValidationError("Request validation failed", { fields: [{ path: "orderedIds", message: "Must list every queued comment exactly once" }] });
      await setPositions(db, companyId, orderedIds);
    },
    async discardQueued(companyId: string, id: string): Promise<void> {
      if (!(await discardQueued(db, companyId, id))) throw new NotFoundError("Queued comment not found or already delivered", { id });
    },
    /** The executor calls this when it builds a prompt: queued comments become real comments by their author, then the prompt shows them. */
    async deliverQueued(tx: Executor, companyId: string, taskId: string, runId: string): Promise<TaskComment[]> {
      const queued = await listQueuedForTask(tx, companyId, taskId);
      const delivered: TaskComment[] = [];
      for (const q of queued) {
        delivered.push(await deps.tasks.addCommentInTx(tx, companyId, taskId, { body: q.body }, toActor(q.authorKind, q.authorId) ?? { kind: "user", id: q.authorId! }, { silent: true }));
      }
      await markDelivered(tx, queued.map((q) => q.id), runId);
      return delivered;
    },
  };
}
export type AgentApiService = ReturnType<typeof createAgentApiService>;
