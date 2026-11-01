import { and, eq } from "drizzle-orm";
import { cases, newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  Actor,
  Approval,
  ApprovalComment,
  ApprovalCreate,
  ApprovalDetail,
  ApprovalEffect,
  ApprovalKind,
  ApprovalList,
  ApprovalResubmit,
  ApprovalStatus,
} from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import * as repo from "../repos/approvals";
import { insertActivity } from "../repos/task-activity";
import { findTask, toTaskSummary } from "../repos/tasks";
import type { ApprovalEffectsSeam } from "./approval-effects";
import type { GovernanceBlockers } from "./governance-blockers";
import { sentences } from "./sentences";
import type { WakeService } from "./wakes";

/**
 * What a `tool_action` approval is handed over to. Late-bound in `app.ts` for the same reason the hire seam is: the
 * tool layer is built after this service and needs `createWithin` from it, so one of the two references is filled
 * in once both exist.
 */
export interface ToolActionsSeam {
  decideFromApproval(companyId: string, approvalId: string, next: "approved" | "rejected", by: Actor, body: { rememberForThisTool: boolean; decisionNote: string }): Promise<void>;
}

export interface ApprovalServiceDeps {
  db: Database;
  log: Logger;
  wakes: Pick<WakeService, "enqueue">;
  governance: GovernanceBlockers;
  /** Where a tool call's decision goes, whichever door it arrived through. */
  toolActions: ToolActionsSeam;
  /** What saying yes does, and the rule it counts on. P5.2: the decision and the act are one transaction. */
  effects: ApprovalEffectsSeam;
}

/**
 * What the service takes. `ApprovalCreate`'s own `kind` excludes `hire_agent` and `budget_override` — those two come
 * from the hire and the budget services, never from a posted body — so the field is widened here and only here.
 *
 * `effect` is what saying yes does. P5.1: a rule that holds an act opens an approval carrying the act the agent was
 * refused, so approving does the act rather than only recording a decision. A posted body never sends one; only a
 * server-side caller does, which is why it is here and not on `ApprovalCreate`.
 */
export type CreateApprovalInput = Omit<ApprovalCreate, "kind"> & { kind?: ApprovalKind | undefined; effect?: ApprovalEffect | undefined };

const DECIDABLE: readonly ApprovalStatus[] = ["pending", "revision_requested"];

export function createApprovalService(deps: ApprovalServiceDeps) {
  const { db } = deps;

  async function requesterName(tx: Executor, companyId: string, requestedBy: Actor | null): Promise<string> {
    if (requestedBy?.kind !== "agent") return "Someone";
    return (await findAgent(tx, companyId, requestedBy.id))?.name ?? "An agent";
  }

  /**
   * The provider the governance recompute asks: the oldest open approval linked to the task. A `tool_action`
   * approval is skipped — the tool layer has its own provider, whose sentence names the tool the call is for, and
   * two providers answering about one row would race on `since` for which sentence the task shows.
   */
  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    const [oldest] = (await repo.listOpenApprovalsForTask(tx, companyId, taskId)).filter((row) => row.kind !== "tool_action");
    if (!oldest) return null;
    const row = repo.toApproval(oldest);
    return { code: "approval_pending" as const, params: { title: row.title, agent: await requesterName(tx, companyId, row.requestedBy) }, since: oldest.createdAt };
  };
  deps.governance.register(provider);

  /** Inside the caller's transaction: the row, the links, the task activity, and the task's sentence. */
  async function createWithin(tx: Executor, companyId: string, input: CreateApprovalInput, requestedBy: Actor | null): Promise<Approval> {
    const row = await repo.insertApproval(tx, {
      id: newId(),
      companyId,
      kind: input.kind ?? "generic",
      status: "pending",
      title: input.title,
      rationale: input.rationale,
      payload: input.payload,
      subject: input.subject,
      // An effect waits until somebody says yes, so a new row carries `pending`. A row with no effect carries null.
      effect: input.effect ?? null,
      effectState: input.effect ? "pending" : null,
      requestedByKind: requestedBy?.kind ?? null,
      requestedById: requestedBy?.id ?? null,
    });
    for (const taskId of input.taskIds) {
      if (!(await findTask(tx, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      await repo.linkTask(tx, companyId, row.id, taskId);
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: requestedBy?.kind ?? null, actorId: requestedBy?.id ?? null, kind: "approval_requested", data: { approvalId: row.id, title: row.title } });
      await deps.governance.recompute(tx, companyId, taskId);
    }
    return repo.toApproval(row);
  }

  async function decide(
    companyId: string,
    id: string,
    next: Extract<ApprovalStatus, "approved" | "rejected" | "revision_requested">,
    decisionNote: string,
    decidedBy: Actor,
    options: { onlyIfPending?: boolean } = {},
  ): Promise<Approval | null> {
    // P5a, the other door: the operator can decide a tool call from the Approvals page as well as from the inbox
    // row, and both have to do exactly the same thing — check the signature, make the call, release the sentence.
    // The tool layer owns all of that, so this hands the decision over whole rather than half-deciding it here.
    if (next !== "revision_requested") {
      const found = await repo.findApproval(db, companyId, id);
      if (found?.kind === "tool_action") {
        await deps.toolActions.decideFromApproval(companyId, id, next, decidedBy, { rememberForThisTool: false, decisionNote });
        const after = await repo.findApproval(db, companyId, id);
        if (!after) throw new NotFoundError("Approval not found", { approvalId: id });
        return repo.toApproval(after);
      }
    }
    const { approval, wake } = await db.transaction(async (tx) => {
      const row = await repo.lockApproval(tx, companyId, id);
      if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
      // The overdue send-out decides only a row that still waits. A person who asked for a change has answered.
      if (options.onlyIfPending && row.status !== "pending") return { approval: null, wake: null };
      if (!DECIDABLE.includes(row.status as ApprovalStatus)) throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      // Task 6.2: a change asked is counted on the row, because a resubmit clears the decision.
      const revisionsRequested = row.revisionsRequested + (next === "revision_requested" ? 1 : 0);
      const updated = (await repo.updateApproval(tx, id, { status: next, decisionNote, decidedByKind: decidedBy.kind, decidedById: decidedBy.id, decidedAt: new Date(), revisionsRequested }))!;
      /**
       * P5.2: saying yes does the act, and the decision counts on the rule behind it.
       *
       * Both happen on this transaction, so the decision, the act and the count are written together. An
       * approval with no effect settles nothing: that is every approval written before P5.1.
       */
      const settled = updated.effect ? await deps.effects.settleWithin(tx, companyId, repo.toApproval(updated), next, decidedBy) : null;
      const settledRow = settled ? (await repo.updateApproval(tx, id, { effectState: settled.effectState, effectError: settled.effectError }))! : updated;
      const taskIds = await repo.listTaskIdsForApproval(tx, companyId, id);
      let stillWaiting = false;
      for (const taskId of taskIds) {
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: decidedBy.kind, actorId: decidedBy.id, kind: "approval_decided", data: { approvalId: id, status: next } });
        // revision_requested still needs the requester, so the sentence stays; the other two resolve it.
        if (next === "revision_requested") stillWaiting = true;
        else if (await deps.governance.release(tx, { companyId, taskId, codes: ["approval_pending"], resolvedBy: "operator" })) stillWaiting = true;
      }
      const decided = repo.toApproval(settledRow);
      const requester = decided.requestedBy;
      const wakeTaskId = taskIds[0] ?? null;
      // Paperclip wakes the requester on approve only: a rejection is read in the thread, not acted on. And not while a
      // task of this approval is still held by another governance cause: the agent could not act on the answer, and its
      // run would clear the sentence that says the work is still waiting.
      const wake = next === "approved" && requester?.kind === "agent" && !stillWaiting ? { agentId: requester.id, taskId: wakeTaskId } : null;
      if (wake) {
        await deps.wakes.enqueue(tx, { companyId, agentId: wake.agentId, taskId: wake.taskId, reason: "approval_approved", detail: `approval:${id}`, requestedBy: decidedBy, payload: { approvalId: id } });
      }
      /*
       * A deliverable sent back wakes the agent that asked, with the person's note.
       *
       * Nobody else reads the note. Without this wake the card waits for a change that no agent knows about. The
       * wake goes on the first open task of the approval. A closed task drops every wake but one, so with no open
       * task the wake has no task, and the payload names the work item.
       */
      if (next === "revision_requested" && decided.effect?.kind === "send_out" && requester?.kind === "agent") {
        // The deliverable is the task. The wake goes on it, because it stays open while the person decides.
        const sentBackTask = await findTask(tx, companyId, decided.effect.taskId);
        await deps.wakes.enqueue(tx, {
          companyId,
          agentId: requester.id,
          taskId: sentBackTask && sentBackTask.status !== "done" && sentBackTask.status !== "cancelled" ? sentBackTask.id : null,
          reason: "commented",
          detail: `revision:${id}:${newId()}`,
          requestedBy: decidedBy,
          payload: { approvalId: id, sentBack: { approvalId: id, taskId: decided.effect.taskId, identifier: sentBackTask?.identifier ?? null, note: decisionNote } },
        });
      }
      if (next === "revision_requested" && decided.effect?.kind === "publish_deliverable" && requester?.kind === "agent") {
        const caseId = decided.effect.caseId;
        const [item] = await tx.select({ identifier: cases.identifier }).from(cases).where(and(eq(cases.companyId, companyId), eq(cases.id, caseId))).limit(1);
        let openTaskId: string | null = null;
        for (const taskId of taskIds) {
          const task = await findTask(tx, companyId, taskId);
          if (task && task.status !== "done" && task.status !== "cancelled") {
            openTaskId = taskId;
            break;
          }
        }
        await deps.wakes.enqueue(tx, {
          companyId,
          agentId: requester.id,
          taskId: openTaskId,
          reason: "commented",
          detail: `revision:${id}:${newId()}`,
          requestedBy: decidedBy,
          payload: { approvalId: id, sentBack: { approvalId: id, caseId, identifier: item?.identifier ?? null, note: decisionNote } },
        });
      }
      return { approval: decided, wake };
    });
    if (approval === null) return null;
    deps.log.info("approval decided", { companyId, approvalId: id, status: next, woke: wake?.agentId ?? null });
    return approval;
  }

  /**
   * The requester takes an open approval back, inside the caller's transaction: `cancelled`, decided by the requester,
   * and every linked task's sentence released. Not a decision: nobody is woken.
   */
  async function cancelWithin(tx: Executor, companyId: string, id: string, by: Actor): Promise<Approval> {
    const row = await repo.lockApproval(tx, companyId, id);
    if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
    if (!DECIDABLE.includes(row.status as ApprovalStatus)) throw new ConflictError(`This was already ${row.status}`, { status: row.status });
    if (row.requestedByKind !== by.kind || row.requestedById !== by.id) throw new ForbiddenError(sentences.notRequester(), { code: "not_requester" });
    const updated = (await repo.updateApproval(tx, id, { status: "cancelled", decisionNote: null, decidedByKind: by.kind, decidedById: by.id, decidedAt: new Date() }))!;
    for (const taskId of await repo.listTaskIdsForApproval(tx, companyId, id)) {
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: by.kind, actorId: by.id, kind: "approval_decided", data: { approvalId: id, status: "cancelled" } });
      await deps.governance.release(tx, { companyId, taskId, codes: ["approval_pending"], resolvedBy: "operator" });
    }
    return repo.toApproval(updated);
  }

  /**
   * An approval sent back goes back to the person, inside the caller's transaction.
   *
   * The rule hold calls it when an agent tries the act again after a change asked. Any agent may try again: the
   * Analyst may close the Writer's task, and the Writer then sends the card on. So there is no requester check.
   */
  async function reopenWithin(tx: Executor, companyId: string, id: string): Promise<Approval> {
    const row = await repo.lockApproval(tx, companyId, id);
    if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
    if (row.status !== "revision_requested") return repo.toApproval(row);
    const updated = (await repo.updateApproval(tx, id, { status: "pending", pendingSince: new Date(), decisionNote: null, decidedByKind: null, decidedById: null, decidedAt: null }))!;
    for (const taskId of await repo.listTaskIdsForApproval(tx, companyId, id)) await deps.governance.recompute(tx, companyId, taskId);
    return repo.toApproval(updated);
  }

  return {
    createWithin,
    cancelWithin,
    reopenWithin,
    provider,

    async create(companyId: string, input: CreateApprovalInput, requestedBy: Actor | null): Promise<Approval> {
      return db.transaction((tx) => createWithin(tx, companyId, input, requestedBy));
    },

    async list(companyId: string, status: "pending" | "all"): Promise<ApprovalList> {
      const rows = await repo.listApprovals(db, companyId, status === "pending" ? repo.OPEN_APPROVAL_STATUSES : undefined);
      return { items: rows.map(repo.toApproval) };
    },

    async get(companyId: string, id: string): Promise<ApprovalDetail> {
      const row = await repo.findApproval(db, companyId, id);
      if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
      const taskIds = await repo.listTaskIdsForApproval(db, companyId, id);
      const tasks = [];
      for (const taskId of taskIds) {
        const task = await findTask(db, companyId, taskId);
        if (task) tasks.push(toTaskSummary(task));
      }
      return { ...repo.toApproval(row), tasks, comments: (await repo.listApprovalComments(db, companyId, id)).map(repo.toApprovalComment) };
    },

    approve: async (companyId: string, id: string, decisionNote: string, by: Actor) => (await decide(companyId, id, "approved", decisionNote, by))!,
    reject: async (companyId: string, id: string, decisionNote: string, by: Actor) => (await decide(companyId, id, "rejected", decisionNote, by))!,
    requestRevision: async (companyId: string, id: string, decisionNote: string, by: Actor) => (await decide(companyId, id, "revision_requested", decisionNote, by))!,
    /**
     * Approve only when the row is still `pending` under its lock. Null when it is not, and nothing changes.
     * The overdue send-out uses it, so a change a person asked a moment ago is never overridden.
     */
    approveIfStillPending: (companyId: string, id: string, decisionNote: string, by: Actor) => decide(companyId, id, "approved", decisionNote, by, { onlyIfPending: true }),

    /** Only the requester sends it back; there is no operator Resubmit (Paperclip has none). */
    async resubmit(companyId: string, id: string, input: ApprovalResubmit, by: Actor): Promise<Approval> {
      return db.transaction(async (tx) => {
        const row = await repo.lockApproval(tx, companyId, id);
        if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
        if (row.status !== "revision_requested") throw new ConflictError(`This is ${row.status}; only an approval sent back for a revision can be resubmitted`, { status: row.status });
        if (row.requestedByKind !== by.kind || row.requestedById !== by.id) throw new ForbiddenError(sentences.notRequester(), { code: "not_requester" });
        const changes: Partial<typeof row> = { status: "pending", pendingSince: new Date(), decisionNote: null, decidedByKind: null, decidedById: null, decidedAt: null };
        if (input.rationale !== undefined) changes.rationale = input.rationale;
        if (input.payload !== undefined) changes.payload = input.payload;
        if (input.subject !== undefined) changes.subject = input.subject;
        const updated = (await repo.updateApproval(tx, id, changes))!;
        for (const taskId of await repo.listTaskIdsForApproval(tx, companyId, id)) await deps.governance.recompute(tx, companyId, taskId);
        return repo.toApproval(updated);
      });
    },

    async comment(companyId: string, id: string, body: string, author: Actor): Promise<ApprovalComment> {
      if (!(await repo.findApproval(db, companyId, id))) throw new NotFoundError("Approval not found", { approvalId: id });
      return repo.toApprovalComment(await repo.insertApprovalComment(db, { id: newId(), companyId, approvalId: id, authorKind: author.kind, authorId: author.id, body }));
    },

    async link(companyId: string, id: string, taskId: string): Promise<void> {
      if (!(await repo.findApproval(db, companyId, id))) throw new NotFoundError("Approval not found", { approvalId: id });
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      await db.transaction(async (tx) => {
        await repo.linkTask(tx, companyId, id, taskId);
        await deps.governance.recompute(tx, companyId, taskId);
      });
    },

    async unlink(companyId: string, id: string, taskId: string): Promise<void> {
      await db.transaction(async (tx) => {
        await repo.unlinkTask(tx, companyId, id, taskId);
        await deps.governance.release(tx, { companyId, taskId, codes: ["approval_pending"], resolvedBy: "operator" });
      });
    },

    /** P1's `/approve` and `/decline` call this so a hire has exactly one record, the approval. */
    async resolveHireApproval(tx: Executor, companyId: string, agentId: string, outcome: "approved" | "rejected", by: Actor): Promise<string | null> {
      const open = (await repo.listApprovals(tx, companyId, repo.OPEN_APPROVAL_STATUSES)).find((row) => row.kind === "hire_agent" && row.payload.agentId === agentId);
      if (!open) return null;
      await repo.updateApproval(tx, open.id, { status: outcome, decisionNote: null, decidedByKind: by.kind, decidedById: by.id, decidedAt: new Date() });
      const requester = repo.toApproval(open).requestedBy;
      if (outcome === "approved" && requester?.kind === "agent") {
        const taskId = typeof open.payload.taskId === "string" ? open.payload.taskId : null;
        await deps.wakes.enqueue(tx, { companyId, agentId: requester.id, taskId, reason: "approval_approved", detail: `approval:${open.id}`, requestedBy: by, payload: { approvalId: open.id, hiredAgentId: agentId } });
      }
      return open.id;
    },
  };
}

export type ApprovalService = ReturnType<typeof createApprovalService>;
export type ApprovalSeam = Pick<ApprovalService, "createWithin" | "resolveHireApproval">;
