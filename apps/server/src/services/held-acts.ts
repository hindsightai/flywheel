import type { Database, Executor } from "@hindsight-os/db";
import type { ActKind, Actor, ApprovePayload, HeldActResult, RequestEffect, TaskCancelByAgent, TaskInteraction } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { functionOfTask, leadOfFunction } from "../repos/function-of-task";
import { findInteraction, findOpenApproveForEffect, personOwesOnTask, toTaskInteraction, type InteractionRow } from "../repos/interactions";
import { listHoldingRules, type RuleRow } from "../repos/rules";
import { findTask, type TaskRow } from "../repos/tasks";
import type { InteractionService } from "./interactions";
import { RULE_SAYS, strictestOf } from "./rule-holds";
import type { TaskService } from "./tasks";

/** Part C5: the acts this service holds. Each one is an effect of an `approve` request. */
export type HeldActEffect = Extract<RequestEffect, { kind: "cancel_task" }>;

/** The agent that asks, on its run. */
export interface ActingAgent {
  companyId: string;
  agentId: string;
  runId: string;
}

export const ONLY_THE_LEAD_CANCELS = "Only the lead of the task's function cancels a task another agent or a person created. Ask the lead.";
const CANCELLED_NOW = "The task is cancelled. No rule holds the cancel.";
const TASK_CLOSED = "This task is closed already. Nothing is left to cancel.";
const WAITS_ON_PERSON = "This task waits on the person. You cannot cancel it.";

/** What the agent reads when a rule holds its act. */
const heldSentence = (act: string, rule: { text: string }) => `${act} waits for a person. ${RULE_SAYS}${rule.text} You are woken when the person decides. Do not block your task for it. Go on with your other work.`;

/**
 * The rule that holds this act in these functions now, or null. It is the strictest active rule of the act.
 *
 * A rule with a sample of one in N holds every act here. The server keeps no count of these acts, so it cannot say
 * which one is the Nth. A sample that cannot place an act holds it, as `decideFor` does.
 */
export async function actHold(db: Executor, companyId: string, functionIds: string | readonly string[] | null, act: ActKind): Promise<RuleRow | null> {
  return strictestOf(await listHoldingRules(db, companyId, functionIds, act));
}

/** The function a task works for: its own, else the one its routine or its team names. */
async function functionIdOfTask(db: Executor, companyId: string, task: Pick<TaskRow, "id" | "businessFunctionId">): Promise<string | null> {
  return task.businessFunctionId ?? (await functionOfTask(db, companyId, task.id))?.functionId ?? null;
}

/**
 * Part C5: the rule that holds a cancel of this task by this agent, or null. An agent that created the task cancels it
 * with no hold. Every other cancel reads the `cancel_task` rules of the task's function.
 */
export async function cancelHold(db: Executor, companyId: string, task: Pick<TaskRow, "id" | "businessFunctionId" | "createdByKind" | "createdById">, agentId: string): Promise<RuleRow | null> {
  if (task.createdByKind === "agent" && task.createdById === agentId) return null;
  return actHold(db, companyId, await functionIdOfTask(db, companyId, task), "cancel_task");
}

export interface HeldActServiceDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "patch" | "cancelWithin">;
  requests: Pick<InteractionService, "requestOnNewTaskWithin" | "refreshApprovalWithin">;
}

/**
 * Part C5: acts that a lead asks for, each held by a rule the person can remove.
 *
 * With no active rule of the act, the server does the act at once. With one, it opens an `approve` request that
 * quotes the rule, on a task of its own. A person's yes runs the act through `applyHeldWithin`.
 */
export function createHeldActService(deps: HeldActServiceDeps) {
  const { db, log } = deps;

  /**
   * Opens the request for a held act, or writes again the one that waits. The request sits on a task of its own, as a
   * held hire does, so the work the act names does not wait on the person.
   */
  async function openWithin(tx: Executor, companyId: string, agentId: string, input: { title: string; detail: string; businessFunctionId: string | null; effect: HeldActEffect; rule: RuleRow; subject?: ApprovePayload["subject"] }, open: InteractionRow | null): Promise<TaskInteraction> {
    const payload: ApprovePayload = { title: input.title.slice(0, 200), detail: `${input.detail}\n\n${RULE_SAYS}${input.rule.text}`, effect: input.effect, ruleId: input.rule.id, ...(input.subject ? { subject: input.subject } : {}) };
    if (open) {
      await deps.requests.refreshApprovalWithin(tx, companyId, open.id, { ...payload, closesTask: true });
      return toTaskInteraction((await findInteraction(tx, companyId, open.id))!);
    }
    return deps.requests.requestOnNewTaskWithin(tx, companyId, { title: payload.title, description: payload.detail ?? "", businessFunctionId: input.businessFunctionId }, payload, { kind: "agent", id: agentId });
  }

  return {
    /**
     * cancel_task. An agent cancels a task it created at once. The lead of the task's function cancels any open task
     * of the function. An active `cancel_task` rule holds that cancel for a person.
     */
    async cancelTask(agent: ActingAgent, taskId: string, input: TaskCancelByAgent): Promise<HeldActResult> {
      const { companyId, agentId } = agent;
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      if (task.status === "done" || task.status === "cancelled") throw new ConflictError(TASK_CLOSED, { code: "task_closed", taskId });
      const reason = input.reason.trim();
      if (task.createdByKind === "agent" && task.createdById === agentId) {
        await deps.tasks.patch(companyId, taskId, { status: "cancelled", resolution: reason }, { kind: "agent", id: agentId, runId: agent.runId });
        return { held: false, request: null, message: CANCELLED_NOW };
      }
      const functionId = await functionIdOfTask(db, companyId, task);
      if (!functionId || (await leadOfFunction(db, companyId, functionId)) !== agentId) throw new ForbiddenError(ONLY_THE_LEAD_CANCELS, { code: "forbidden", taskId });
      const request = await db.transaction(async (tx) => {
        const open = await findOpenApproveForEffect(tx, companyId, "cancel_task", "taskId", taskId);
        const rule = await cancelHold(tx, companyId, task, agentId);
        if (!rule) {
          if (await personOwesOnTask(tx, companyId, taskId)) throw new ConflictError(WAITS_ON_PERSON, { code: "waits_on_person", taskId });
          if (!(await deps.tasks.cancelWithin(tx, companyId, taskId, { kind: "agent", id: agentId }, reason))) throw new ConflictError(TASK_CLOSED, { code: "task_closed", taskId });
          return null;
        }
        const action = "Cancel the task";
        return openWithin(
          tx,
          companyId,
          agentId,
          {
            title: `${action}: ${task.identifier}`,
            detail: `The lead asks to cancel ${task.identifier} "${task.title}". The reason: ${reason}`,
            businessFunctionId: functionId,
            effect: { kind: "cancel_task", taskId, agentId, reason },
            rule,
            subject: { kind: "task_action", action, taskIdentifier: task.identifier, taskTitle: task.title, taskId },
          },
          open,
        ).then((made) => ({ made, rule }));
      });
      if (!request) {
        log.info("the lead cancelled a task", { companyId, taskId, agentId });
        return { held: false, request: null, message: CANCELLED_NOW };
      }
      log.info("a rule held a cancel", { companyId, taskId, agentId, ruleId: request.rule.id, requestId: request.made.id });
      return { held: true, request: request.made, message: heldSentence("The cancel", request.rule) };
    },

    /** The yes to a held act, on the deciding transaction. A throw becomes the request's error. */
    async applyHeldWithin(tx: Executor, companyId: string, effect: HeldActEffect, by: Actor): Promise<void> {
      switch (effect.kind) {
        case "cancel_task":
          if (!(await deps.tasks.cancelWithin(tx, companyId, effect.taskId, by, effect.reason))) throw new Error("That task is already closed, so it was not cancelled.");
          return;
      }
    },
  };
}

export type HeldActService = ReturnType<typeof createHeldActService>;
