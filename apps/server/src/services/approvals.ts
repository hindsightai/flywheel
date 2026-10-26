import { newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  Actor,
  Approval,
  ApprovalComment,
  ApprovalCreate,
  ApprovalDetail,
  ApprovalKind,
  ApprovalList,
  ApprovalResubmit,
  ApprovalStatus,
} from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { lockCompany } from "../repos/companies";
import * as repo from "../repos/approvals";
import { insertActivity } from "../repos/task-activity";
import { findTask, toTaskSummary } from "../repos/tasks";
import type { GovernanceBlockers } from "./governance-blockers";
import type { OrgProposalService } from "./org-proposals";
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

/**
 * P10a Task 10: what an `org_proposal` decision does — hire the team, or tell the Chief why not. A holder rather than
 * the service, because the org-proposal service is built after this one (it needs the agent, key-result, orientation and
 * task services, and the orientation service needs this one).
 */
export interface OrgProposalsSeam {
  current: Pick<OrgProposalService, "onDecided" | "wakeTaskId"> | null;
}

export interface ApprovalServiceDeps {
  db: Database;
  log: Logger;
  wakes: Pick<WakeService, "enqueue">;
  governance: GovernanceBlockers;
  /** Where a tool call's decision goes, whichever door it arrived through. */
  toolActions: ToolActionsSeam;
  /** Where an `org_proposal` decision goes; absent in the few callers that never see a Chief. */
  orgProposals?: OrgProposalsSeam | undefined;
}

/**
 * What the service takes. `ApprovalCreate`'s own `kind` excludes `hire_agent` and `budget_override` — those two come
 * from the hire and the budget services, never from a posted body — so the field is widened here and only here.
 */
export type CreateApprovalInput = Omit<ApprovalCreate, "kind"> & { kind?: ApprovalKind | undefined };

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
    /** On a team proposal: the hires the operator ticked. Omitted means all of them; it is ignored by every other kind. */
    approvedHires?: readonly string[] | undefined,
  ): Promise<Approval> {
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
      // Approving a team hires under the company lock; the Chief's propose route takes the company lock and then the
      // earlier proposal's row. Same order here, or the two meet head-on the moment the Boss approves while she re-plans.
      const peek = await repo.findApproval(tx, companyId, id);
      if (peek?.kind === "org_proposal" && !(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
      const row = await repo.lockApproval(tx, companyId, id);
      if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
      if (!DECIDABLE.includes(row.status as ApprovalStatus)) throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      const updated = (await repo.updateApproval(tx, id, { status: next, decisionNote, decidedByKind: decidedBy.kind, decidedById: decidedBy.id, decidedAt: new Date() }))!;
      const taskIds = await repo.listTaskIdsForApproval(tx, companyId, id);
      let stillWaiting = false;
      for (const taskId of taskIds) {
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: decidedBy.kind, actorId: decidedBy.id, kind: "approval_decided", data: { approvalId: id, status: next } });
        // revision_requested still needs the requester, so the sentence stays; the other two resolve it.
        if (next === "revision_requested") stillWaiting = true;
        else if (await deps.governance.release(tx, { companyId, taskId, codes: ["approval_pending"], resolvedBy: "operator" })) stillWaiting = true;
      }
      const decided = repo.toApproval(updated);
      const requester = decided.requestedBy;
      // P10a Task 10: a team proposal's decision hires the team (approved) or tells the Chief why not (rejected, or
      // sent back) — in this transaction, before the wake, so the Chief's run finds the hires already in place.
      let wakeTaskId = taskIds[0] ?? null;
      if (decided.kind === "org_proposal") {
        if (!deps.orgProposals?.current) throw new ConflictError("This server has no org-proposal service; the team proposal cannot be decided here", { approvalId: id });
        await deps.orgProposals.current.onDecided(tx, decided, next, decidedBy, decisionNote, approvedHires);
        // The proposal links no task (D10: the Boss's thread shows no "approval pending" on her own conversation), so
        // the wake rides the conversation the Chief talks to the Boss on.
        wakeTaskId = deps.orgProposals.current.wakeTaskId(decided) ?? wakeTaskId;
      }
      // Paperclip wakes the requester on approve only: a rejection is read in the thread, not acted on. And not while a
      // task of this approval is still held by another governance cause: the agent could not act on the answer, and its
      // run would clear the sentence that says the work is still waiting.
      const wake = next === "approved" && requester?.kind === "agent" && !stillWaiting ? { agentId: requester.id, taskId: wakeTaskId } : null;
      if (wake) {
        await deps.wakes.enqueue(tx, { companyId, agentId: wake.agentId, taskId: wake.taskId, reason: "approval_approved", detail: `approval:${id}`, requestedBy: decidedBy, payload: { approvalId: id } });
      }
      return { approval: decided, wake };
    });
    deps.log.info("approval decided", { companyId, approvalId: id, status: next, woke: wake?.agentId ?? null });
    return approval;
  }

  /**
   * The requester takes an open approval back, inside the caller's transaction: `cancelled`, decided by the requester,
   * and every linked task's sentence released. P10a's `propose_team` cancels the proposal it is replacing this way, so
   * the Boss never has two team proposals on the desk. Not a decision: nobody is woken.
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

  return {
    createWithin,
    cancelWithin,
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

    approve: (companyId: string, id: string, decisionNote: string, by: Actor, approvedHires?: readonly string[] | undefined) =>
      decide(companyId, id, "approved", decisionNote, by, approvedHires),
    reject: (companyId: string, id: string, decisionNote: string, by: Actor) => decide(companyId, id, "rejected", decisionNote, by),
    requestRevision: (companyId: string, id: string, decisionNote: string, by: Actor) => decide(companyId, id, "revision_requested", decisionNote, by),

    /** Only the requester sends it back; there is no operator Resubmit (Paperclip has none). */
    async resubmit(companyId: string, id: string, input: ApprovalResubmit, by: Actor): Promise<Approval> {
      return db.transaction(async (tx) => {
        const row = await repo.lockApproval(tx, companyId, id);
        if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
        if (row.status !== "revision_requested") throw new ConflictError(`This is ${row.status}; only an approval sent back for a revision can be resubmitted`, { status: row.status });
        if (row.requestedByKind !== by.kind || row.requestedById !== by.id) throw new ForbiddenError(sentences.notRequester(), { code: "not_requester" });
        const changes: Partial<typeof row> = { status: "pending", decisionNote: null, decidedByKind: null, decidedById: null, decidedAt: null };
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
