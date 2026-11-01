import { newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  Actor,
  InteractionAccept,
  InteractionCreate,
  InteractionReject,
  InteractionRespond,
  InteractionVerdicts,
  SuggestedTasksPayload,
  TaskInteraction,
  TaskInteractionList,
} from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import * as repo from "../repos/interactions";
import { insertActivity } from "../repos/task-activity";
import { findTask } from "../repos/tasks";
import type { AccessRequestRow } from "../repos/access-requests";
import type { GovernanceBlockers } from "./governance-blockers";
import { sentences } from "./sentences";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

export interface InteractionServiceDeps {
  db: Database;
  log: Logger;
  wakes: Pick<WakeService, "enqueue">;
  /** `createWithin` and not `create`: the suggested tasks the operator ticked must commit with the accept. */
  tasks: Pick<TaskService, "createWithin">;
  governance: GovernanceBlockers;
  /**
   * Part 3: an answer to a setup request closes its task and may start the function. The setup service is built
   * after this one, so the seam is filled in later. It does nothing until then.
   */
  setup?: SetupAnswerSeam;
}

/** What the setup service does when the person answers one of its requests. */
export interface SetupAnswerSeam {
  /** Before the request is locked: the sign-in a declined connect task carries. */
  lockDeclineWithin(tx: Executor, companyId: string, interactionId: string): Promise<AccessRequestRow | null>;
  /** After the request is locked and before it is written. It throws to refuse an answer that does not fit. */
  answeredWithin(tx: Executor, row: repo.InteractionRow, status: "answered" | "accepted" | "rejected", result: Record<string, unknown>, by: Actor, request: AccessRequestRow | null): Promise<void>;
}

/** The two codes an open interaction can put on a task: a question asks for a choice, a confirmation for a yes or no. */
const CODE_FOR_KIND = { questions: "question_pending", item_verdicts: "question_pending", suggested_tasks: "question_pending", confirmation: "confirmation_pending", checkbox_confirmation: "confirmation_pending" } as const;

/** The delivery retry: an answer whose wake was refused is tried again every minute, at most five times. */
export const DELIVERY_MAX_ATTEMPTS = 5;
export const DELIVERY_RETRY_AFTER_MS = 60_000;

export function createInteractionService(deps: InteractionServiceDeps) {
  const { db } = deps;

  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    const row = await repo.findPendingForTask(tx, companyId, taskId);
    if (!row) return null;
    const agent = row.requestedByAgentId ? await findAgent(tx, companyId, row.requestedByAgentId) : null;
    return { code: CODE_FOR_KIND[row.kind as keyof typeof CODE_FOR_KIND], params: { title: row.title, agent: agent?.name ?? "The agent" }, since: row.createdAt };
  };
  deps.governance.register(provider);

  async function load(tx: Executor, companyId: string, id: string) {
    const row = await repo.lockInteraction(tx, companyId, id);
    if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
    if (row.status !== "pending") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
    return row;
  }

  /** The answer is delivered by waking the asking agent; `delivery` remembers whether that worked. */
  async function deliver(tx: Executor, row: repo.InteractionRow, by: Actor): Promise<"pending" | "failed"> {
    if (!row.requestedByAgentId) return "failed";
    const outcome = await deps.wakes.enqueue(tx, {
      companyId: row.companyId,
      agentId: row.requestedByAgentId,
      taskId: row.taskId,
      reason: "question_answered",
      detail: `interaction:${row.id}`,
      requestedBy: by,
      payload: { interactionId: row.id },
    });
    return outcome.kind === "enqueued" || outcome.kind === "coalesced" || outcome.kind === "deferred" || outcome.kind === "duplicate" ? "pending" : "failed";
  }

  /** Suggested tasks the operator ticked become real tasks, parented to the asking task, in the same transaction. */
  const createSuggested = (selected: readonly string[] | undefined) => async (tx: Executor, row: repo.InteractionRow, by: Actor) => {
    if (row.kind !== "suggested_tasks") return;
    const payload = row.payload as unknown as SuggestedTasksPayload;
    const keys = selected ?? payload.tasks.map((t) => t.clientKey);
    // The asking agent is the author where it still exists (`requested_by_agent_id` is ON DELETE SET NULL); otherwise
    // the operator who accepted is. Never `id: ""` — the task create validates the actor and would answer its own 404.
    const author: Actor = row.requestedByAgentId ? { kind: "agent", id: row.requestedByAgentId } : by;
    for (const suggestion of payload.tasks) {
      if (!keys.includes(suggestion.clientKey)) continue;
      await deps.tasks.createWithin(
        tx,
        row.companyId,
        {
          title: suggestion.title,
          description: suggestion.description,
          status: "todo",
          priority: suggestion.priority,
          assignee: suggestion.assignee,
          projectId: suggestion.projectId,
          parentTaskId: row.taskId,
          dueDate: null,
        },
        author,
      );
    }
  };

  /** Every verb lands here: record the result, release the sentence, deliver, write the activity. */
  async function resolve(
    companyId: string,
    id: string,
    status: "answered" | "accepted" | "rejected",
    result: Record<string, unknown>,
    by: Actor,
    onAccept?: (tx: Executor, row: repo.InteractionRow, by: Actor) => Promise<void>,
  ): Promise<TaskInteraction> {
    return db.transaction(async (tx) => {
      const request = status === "rejected" && deps.setup ? await deps.setup.lockDeclineWithin(tx, companyId, id) : null;
      const row = await load(tx, companyId, id);
      if (deps.setup) await deps.setup.answeredWithin(tx, row, status, result, by, request);
      if (onAccept) await onAccept(tx, row, by);
      // A request the install made has no agent to wake. Nothing is owed a delivery.
      const delivery = row.requestedByAgentId ? await deliver(tx, row, by) : "not_applicable";
      const updated = (await repo.updateInteraction(tx, id, {
        status,
        result,
        resolvedByKind: by.kind,
        resolvedById: by.id,
        resolvedAt: new Date(),
        delivery,
        deliveryAttempts: delivery === "not_applicable" ? 0 : 1,
        ...(delivery === "pending" ? { deliveredAt: new Date() } : {}),
      }))!;
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "question_answered", data: { interactionId: id, status, kind: row.kind } });
      await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: ["question_pending", "confirmation_pending"], resolvedBy: "operator" });
      return repo.toTaskInteraction(updated);
    });
  }

  return {
    provider,

    /** The agent door: a key, and the run only when the header named one. */
    async ask(companyId: string, agentId: string, taskId: string, runId: string | null, input: InteractionCreate): Promise<TaskInteraction> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return db.transaction(async (tx) => {
        const row = await repo.insertInteraction(tx, {
          id: newId(),
          companyId,
          taskId,
          kind: input.kind,
          status: "pending",
          title: input.title,
          payload: input.payload as unknown as Record<string, unknown>,
          requestedByAgentId: agentId,
          sourceRunId: runId,
          idempotencyKey: runId ? `${runId}:${input.title}` : null,
          delivery: "not_applicable",
        });
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: "agent", actorId: agentId, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
        await deps.governance.recompute(tx, companyId, taskId);
        return repo.toTaskInteraction(row);
      });
    },

    /**
     * Part 3: the request an install makes of the person, on the caller's transaction.
     *
     * No agent asked it, so no agent is woken by the answer. The payload carries `setup: true`.
     */
    async raiseSetupWithin(tx: Executor, companyId: string, taskId: string, input: InteractionCreate): Promise<TaskInteraction> {
      const row = await repo.insertInteraction(tx, {
        id: newId(),
        companyId,
        taskId,
        kind: input.kind,
        status: "pending",
        title: input.title,
        payload: { ...(input.payload as unknown as Record<string, unknown>), setup: true },
        requestedByAgentId: null,
        sourceRunId: null,
        idempotencyKey: null,
        delivery: "not_applicable",
      });
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: null, actorId: null, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
      await deps.governance.recompute(tx, companyId, taskId);
      return repo.toTaskInteraction(row);
    },

    /**
     * A setup request that something else answered, such as a saved sign-in. It closes with no wake and no hook.
     */
    async settleWithin(tx: Executor, companyId: string, id: string, status: "accepted" | "rejected", result: Record<string, unknown>, by: Actor): Promise<void> {
      const row = await repo.lockInteraction(tx, companyId, id);
      if (!row || row.status !== "pending") return;
      await repo.updateInteraction(tx, id, { status, result, resolvedByKind: by.kind, resolvedById: by.id, resolvedAt: new Date(), delivery: "not_applicable" });
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "question_answered", data: { interactionId: id, status, kind: row.kind } });
      await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: ["question_pending", "confirmation_pending"], resolvedBy: "operator" });
    },

    async list(companyId: string, taskId: string): Promise<TaskInteractionList> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return { items: (await repo.listInteractionsForTask(db, companyId, taskId)).map(repo.toTaskInteraction) };
    },

    respond: (companyId: string, id: string, input: InteractionRespond, by: Actor) => resolve(companyId, id, "answered", { answers: input.answers }, by),
    verdicts: (companyId: string, id: string, input: InteractionVerdicts, by: Actor) => resolve(companyId, id, "answered", { verdicts: input.verdicts }, by),
    reject: (companyId: string, id: string, input: InteractionReject, by: Actor) => resolve(companyId, id, "rejected", { reason: input.reason }, by),
    accept: (companyId: string, id: string, input: InteractionAccept, by: Actor) =>
      resolve(
        companyId,
        id,
        "accepted",
        {
          ...(input.selectedOptionIds ? { selectedOptionIds: input.selectedOptionIds } : {}),
          ...(input.selectedClientKeys ? { selectedClientKeys: input.selectedClientKeys } : {}),
          ...(input.note ? { note: input.note } : {}),
        },
        by,
        createSuggested(input.selectedClientKeys),
      ),

    /** The asking agent takes its own question back; nobody else can, and the operator cannot cancel it at all. */
    async withdraw(companyId: string, id: string, agentId: string): Promise<TaskInteraction> {
      return db.transaction(async (tx) => {
        const row = await load(tx, companyId, id);
        if (row.requestedByAgentId !== agentId) {
          const asker = row.requestedByAgentId ? await findAgent(tx, companyId, row.requestedByAgentId) : null;
          throw new ForbiddenError(sentences.notTheAsker(asker?.name ?? "the agent that asked"), { code: "not_the_asker" });
        }
        const updated = (await repo.updateInteraction(tx, id, { status: "withdrawn", resolvedByKind: "agent", resolvedById: agentId, resolvedAt: new Date(), delivery: "not_applicable" }))!;
        await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: ["question_pending", "confirmation_pending"], resolvedBy: "run_advanced" });
        return repo.toTaskInteraction(updated);
      });
    },

    /** The 60 s phase: an answer whose wake was refused (the agent was paused, say) is delivered again when it can be. */
    async retryDeliveries(now: Date): Promise<number> {
      let delivered = 0;
      for (const row of await repo.listUndelivered(db, new Date(now.getTime() - DELIVERY_RETRY_AFTER_MS), DELIVERY_MAX_ATTEMPTS)) {
        // No asking agent left to wake (the row's `requested_by_agent_id` was nulled by a retirement): nothing to retry.
        if (!row.requestedByAgentId) continue;
        const asker: Actor = { kind: "agent", id: row.requestedByAgentId };
        await db.transaction(async (tx) => {
          const delivery = await deliver(tx, row, asker);
          await repo.updateInteraction(tx, row.id, { delivery, deliveryAttempts: row.deliveryAttempts + 1, ...(delivery === "pending" ? { deliveredAt: new Date() } : {}) });
          if (delivery === "pending") delivered += 1;
        });
      }
      if (delivered > 0) deps.log.info("redelivered answers", { delivered });
      return delivered;
    },
  };
}

export type InteractionService = ReturnType<typeof createInteractionService>;
