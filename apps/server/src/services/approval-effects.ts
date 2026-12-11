import type { StageMoves } from "./stage-moves";
import { unverifiedLegacyHandoff } from "../repos/unverified-handoffs";
import { tasks, workProducts } from "@hindsight-os/db";
import { and, eq } from "drizzle-orm";
import { deliveryAuthorization } from "./rule-holds";
import { findWorkProduct } from "../repos/work-products";
import type { Tx } from "@hindsight-os/db";
import type { GettingStartedService } from "./getting-started";
import type { Actor, RequestEffect, RequestEffectState } from "@hindsight-os/shared";
import { ConflictError } from "../errors";
import type { Logger } from "../log";
import { findAgent, updateAgent } from "../repos/agents";
import type { AgentService } from "./agents";
import type { HeldActService, PreparedAct } from "./held-acts";
import type { PlanService } from "./plans";
import { countDecisionWithin } from "./rule-holds";
import type { SkillService } from "./skills";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

/** The three decisions a person makes on an `approve` request. */
export type ApprovalDecision = "approved" | "rejected" | "revision_requested";

/** What a decision writes back on the request: where the act got to, and why it did not happen. */
export interface EffectOutcome {
  effectState: RequestEffectState;
  effectError: string | null;
  skillVersionId?: string;
  /** Part C5b: work the act left for after the deciding transaction commits, because it reaches Hindsight. */
  after?: () => Promise<void>;
}

/**
 * Part 3, Task 3.14: what an `approve` request hands its decision to.
 *
 * The request carries the effect, the rule that held the act, and the words for the act. The note is the
 * person's words, or the reason the system gives when nobody answered in time.
 */
export interface RequestToSettle {
  id: string;
  effect: RequestEffect | null;
  ruleId: string | null;
  /** The act in words, as `Send out the short video`. Null when the request names no act. */
  action: string | null;
  note: string | null;
  /** Part C5b: what `prepareBeforeDecision` read for this act, before the deciding transaction opened. */
  prepared?: PreparedAct | null;
}

/** What the interaction service hands a decision to. Late-bound in `app.ts`, because the effect acts through services built after it. */
export interface RequestEffectsSeam {
  settleRequestWithin(tx: Tx, companyId: string, request: RequestToSettle, next: ApprovalDecision, by: Actor): Promise<EffectOutcome>;
  /**
   * Part C5b: the read a yes needs before the deciding transaction opens, such as a harness probe. It holds no
   * lock. Null when the act needs no read.
   */
  prepareBeforeDecision?(companyId: string, effect: RequestEffect): Promise<PreparedAct | null>;
}

/** Part E, Task E3b: what a person reads when the agent's setting changed after the card opened. */
export const SETTING_CHANGED = "This setting changed since the card opened. Change it on the agent's page.";

export interface ApprovalEffectsDeps {
  moves?: Pick<StageMoves, "moveWithin">;
  log: Logger;
  /** Part 3: `send_out` marks the deliverable task done. Its done is what sends it out. `complete_task` closes a reviewed task. */
  tasks: Pick<TaskService, "sendOutWithin" | "doneWithin">;
  /** Task 3.16: `hire_agent` starts a held hire on a yes and retires it on a no. */
  agents: Pick<AgentService, "decideHireWithin">;
  /** Part 9, Task 9.3: `accept_plan` marks the function's plan accepted, so its lead may hire. */
  plans: Pick<PlanService, "acceptWithin">;
  /** Part C2: `write_skill` writes the skill change a rule held. */
  skills: Pick<SkillService, "applyHeldWriteWithin">;
  /** Part C5: the acts a lead asked for, which a rule held. */
  heldActs: Pick<HeldActService, "applyHeldWithin" | "prepareHeld" | "declineHeldWithin">;
  /** Part E, Task E3b: a yes to a runtime fix starts the stopped task again. Absent in older tests. */
  wakes?: Pick<WakeService, "enqueue">;
  /** Part 3: the boss's yes to the pilot ends the pilot step. */
  gettingStarted?: Pick<GettingStartedService, "pilotApprovedWithin">;
}

/** The effect as a log line reads it. A held skill change carries its files, and the log keeps only the slug. */
function loggedEffect(effect: RequestEffect): Record<string, unknown> {
  if (effect.kind !== "write_skill") return effect;
  const { files: _files, ...rest } = effect;
  return rest;
}

/**
 * Saying yes does the act.
 *
 * Two things happen on the deciding transaction, in this order.
 *
 * The decision is counted on the rule behind the request. Approved counts one clean approval. Rejected and a change
 * asked count one change asked and set the clean count back to zero. The offer to hold a sample rests on that count.
 * A system decision, when nobody answered in time, counts nothing: no person decided.
 *
 * Then a yes runs the act. `send_out` marks the deliverable task done through `tasks.sendOutWithin`. It does not call
 * the rule hold, which would open a second request for the act a person has just approved.
 *
 * The act runs inside a savepoint. An act that throws rolls back to the savepoint and nothing else: the request
 * still reads accepted, `effectState` reads `failed`, and `effectError` carries the sentence.
 */
export function createApprovalEffects(deps: ApprovalEffectsDeps) {
  /**
   * The words on the task's timeline. The subject of a rule's request names the act, as `Send out the short video`.
   * A system decision carries its reason in the note, so the timeline says why the act went.
   */
  function resolutionOf(act: string | null, note: string | null, by: Actor): string {
    const why = by.kind === "system" && note ? note : "The boss approved it.";
    return act === null ? why : `${act}. ${why}`;
  }

  /**
   * Count the decision on the rule the request came from.
   *
   * The rule's id is in the payload the hold wrote, so the count needs no second read of the task. A count
   * runs whatever the act then does: the number records what the person decided about the work, and an act that
   * failed afterwards is not a change the person asked for.
   */
  async function count(tx: Tx, companyId: string, ruleId: string | null, next: ApprovalDecision, by: Actor): Promise<void> {
    await countDecisionWithin(tx, deps.log, companyId, ruleId, next === "approved" ? "clean" : "change", by);
  }

  /**
   * Part 3, Task 3.14: a decision on an `approve` request, on the deciding transaction.
   *
   * The decision counts on the rule first. Then a yes runs the act inside a
   * savepoint, so an act that throws leaves the decision written and says why in `effectError`.
   */
  async function settleRequestWithin(tx: Tx, companyId: string, request: RequestToSettle, next: ApprovalDecision, by: Actor): Promise<EffectOutcome> {
    await count(tx, companyId, request.ruleId, next, by);
    const effect = request.effect;
    if (next === "revision_requested") return { effectState: "pending", effectError: null };
    const refused = { effectState: "failed" as const, effectError: "The boss refused it, so the act did not happen." };
    // A no is a refusal, also on a request that carries no act.
    if (effect === null) return next === "rejected" ? refused : { effectState: "pending", effectError: null };
    if (next === "rejected") {
      // A refused hire is declined, so the waiting agent is retired and gives up its key. Nothing else runs on a no.
      if (effect.kind === "hire_agent") {
        try {
          await tx.transaction((inner) => deps.agents.decideHireWithin(inner, companyId, effect.agentId, "rejected", by));
        } catch (err) {
          deps.log.warn("a refused hire was not declined", { companyId, interactionId: request.id, agentId: effect.agentId, reason: err instanceof Error ? err.message : String(err) });
        }
      }
      // PRD 4.2: a refused new goal is declined. The decline runs in a savepoint, so a failure leaves the no written.
      if (effect.kind === "set_goal") {
        try {
          await tx.transaction((inner) => deps.heldActs.declineHeldWithin(inner, companyId, effect));
        } catch (err) {
          deps.log.warn("a refused goal was not declined", { companyId, interactionId: request.id, goalId: effect.goalId, reason: err instanceof Error ? err.message : String(err) });
        }
      }
      return refused;
    }
    let skillVersionId: string | undefined;
    let after: (() => Promise<void>) | null = null;
    try {
      await tx.transaction(async (inner) => {
        switch (effect.kind) {
          case "send_out":
            if (effect.resumeDelivery) {
              const [task] = await inner.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, effect.taskId))).for("update");
              if (!task?.workProductId || ["done", "cancelled"].includes(task.status)) throw new Error("This delivery task is closed.");
              const work = await findWorkProduct(inner, companyId, task.workProductId, { lock: true });
              const recovery = work && await unverifiedLegacyHandoff(inner, work);
              if (!work || work.closedAt || (work.sentOutAt && !recovery) || (task.workProductStageId && work.stageId !== task.workProductStageId)) throw new Error("The delivery stage changed.");
              const selected = await deliveryAuthorization(inner, work);
              if (!recovery) await inner.update(workProducts).set({ approvedRevisionId: selected.revisionId, deliveryAuthorization: selected }).where(eq(workProducts.id, work.id));
              await inner.update(tasks).set({ status: "todo", waitingOn: null, waitingSince: null }).where(eq(tasks.id, task.id));
              break;
            }
            if (effect.move) {
              const { workProductId, fromStageId, toStageId, note, task } = effect.move;
              const work = await findWorkProduct(inner, companyId, workProductId, { lock: true });
              if (!work || work.stageId !== fromStageId || !deps.moves) throw new Error("The delivery stage changed after the review opened.");
              const moved = await deps.moves.moveWithin(inner, { companyId, workProductId, toStageId, by, note, taskId: effect.taskId, task });
              if (moved.held || moved.asked) throw new Error(moved.held?.refusal ?? moved.asked);
            }
            await deps.tasks.sendOutWithin(inner, companyId, effect.taskId, resolutionOf(request.action, request.note, by), by, request.id);
            // Part 3: the boss's yes to the pilot's send-out ends the pilot step.
            await deps.gettingStarted?.pilotApprovedWithin(inner, companyId, effect.taskId, by);
            break;
          case "complete_task":
            if (!(await deps.tasks.doneWithin(inner, companyId, effect.taskId, resolutionOf(request.action, request.note, by), by, { winningInteractionId: request.id }))) throw new Error("That task is already closed, so it was not marked done.");
            // Part 3: the boss's yes to the review of the pilot's last stage ends the pilot step.
            await deps.gettingStarted?.pilotApprovedWithin(inner, companyId, effect.taskId, by);
            break;
          case "hire_agent":
            await deps.agents.decideHireWithin(inner, companyId, effect.agentId, "approved", by);
            break;
          case "accept_plan":
            await deps.plans.acceptWithin(inner, companyId, effect);
            break;
          case "write_skill":
            skillVersionId = await deps.skills.applyHeldWriteWithin(inner, companyId, effect);
            break;
          case "cancel_task":
          case "change_testing":
          case "change_pacing":
          case "change_north_star":
          case "decide_hypothesis":
          case "set_goal":
          case "decide_goal":
          case "schedule_work":
          case "retire_agent":
          case "create_function":
            after = await deps.heldActs.applyHeldWithin(inner, companyId, effect, by, request.prepared ?? null);
            break;
          // The tool layer makes a held call outside this transaction, because the call goes upstream. The
          // interaction service hands it over before it gets here.
          case "run_tool_call":
            throw new Error("A held tool call is made by the tool layer, not here.");
          case "turn_on_shell_network":
            await turnOnShellNetwork(inner, companyId, effect, by);
            break;
          default: {
            // A request that an older version stored can carry an act that the server no longer has. Its yes fails, and says so.
            const removed: never = effect;
            throw new Error(`The server no longer does this act: ${String((removed as { kind?: unknown }).kind)}.`);
          }
        }
      });
      deps.log.info("a request did the act it carried", { companyId, interactionId: request.id, ...loggedEffect(effect) });
      return { effectState: "done", effectError: null, ...(skillVersionId ? { skillVersionId } : {}), ...(after ? { after } : {}) };
    } catch (err) {
      // A request that changed during the yes is not decided. The person opens it again and decides what it says now.
      // Part E, Task E3b: an agent's setting that changed since the card opened is the same case.
      if (err instanceof ConflictError && (err.details?.code === "request_changed" || err.details?.code === "setting_changed")) throw err;
      const sentence = err instanceof Error && err.message !== "" ? err.message : "The act failed.";
      deps.log.warn("a request was approved and the act failed", { companyId, interactionId: request.id, ...loggedEffect(effect), reason: sentence });
      return { effectState: "failed", effectError: sentence };
    }
  }

  /**
   * Part E, Task E3b: the yes saves the one setting the fault needs and starts the task again in a fresh run. The
   * other settings of the agent stay as they are.
   */
  /**
   * Part E, Task E3b: the yes changes one setting of one agent. It changes it only while the setting is what the card
   * showed: the agent runs on the same harness, that harness has the setting, and the setting is still off. Otherwise a
   * person changed the agent since the card opened, and the yes changes nothing.
   */
  async function turnOnShellNetwork(tx: Tx, companyId: string, effect: Extract<RequestEffect, { kind: "turn_on_shell_network" }>, by: Actor): Promise<void> {
    const agent = await findAgent(tx, companyId, effect.agentId);
    const harness = agent?.harness ?? null;
    const asShown = harness !== null && (effect.harnessKind === undefined || harness.kind === effect.harnessKind) && Object.hasOwn(harness.config, "networkAccess") && harness.config.networkAccess === false;
    if (!agent || !harness || !asShown) throw new ConflictError(SETTING_CHANGED, { code: "setting_changed", agentId: effect.agentId });
    await updateAgent(tx, companyId, agent.id, { harness: { ...harness, config: { ...harness.config, networkAccess: true } } });
    await deps.wakes?.enqueue(tx, { companyId, agentId: agent.id, taskId: effect.taskId, reason: "retry", detail: `runtime-fix:${effect.taskId}`, requestedBy: by, payload: { forceFreshSession: true } });
  }

  /** Part C5b: the held acts read what they need before the deciding transaction. Every other act reads nothing. */
  const prepareBeforeDecision = (companyId: string, effect: RequestEffect): Promise<PreparedAct | null> => deps.heldActs.prepareHeld(companyId, effect);

  return { settleRequestWithin, prepareBeforeDecision };
}
