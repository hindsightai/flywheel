import type { Tx } from "@hindsight-os/db";
import type { Actor, Approval, ApprovalEffectState, ApprovalStatus, RequestEffect } from "@hindsight-os/shared";
import type { Logger } from "../log";
import type { AgentService } from "./agents";
import type { PipelineService } from "./pipelines";
import type { RuleHoldService } from "./rule-holds";
import type { TaskService } from "./tasks";

/** The three decisions a person makes on an approval. */
export type ApprovalDecision = Extract<ApprovalStatus, "approved" | "rejected" | "revision_requested">;

/** What a decision writes back on the approval row: where the act got to, and why it did not happen. */
export interface EffectOutcome {
  effectState: ApprovalEffectState;
  effectError: string | null;
}

/** What the approval service hands a decision to. Late-bound in `app.ts`, because the effect acts through services built after it. */
export interface ApprovalEffectsSeam {
  settleWithin(tx: Tx, companyId: string, approval: Approval, next: ApprovalDecision, by: Actor): Promise<EffectOutcome>;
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
}

/** What the interaction service hands a decision to. Late-bound in `app.ts`, like the approval seam. */
export interface RequestEffectsSeam {
  settleRequestWithin(tx: Tx, companyId: string, request: RequestToSettle, next: ApprovalDecision, by: Actor): Promise<EffectOutcome>;
}

export interface ApprovalEffectsDeps {
  log: Logger;
  pipelines: Pick<PipelineService, "resolveCaseWithin">;
  ruleHolds: Pick<RuleHoldService, "recordDecisionWithin">;
  /** Part 3: `send_out` marks the deliverable task done. Its done is what sends it out. `complete_task` closes a reviewed task. */
  tasks: Pick<TaskService, "sendOutWithin" | "doneWithin">;
  /** Task 3.16: `hire_agent` starts a held hire on a yes and retires it on a no. */
  agents: Pick<AgentService, "decideHireWithin">;
}

/**
 * Saying yes does the act.
 *
 * P5.1 opened an approval carrying `{ kind: "publish_deliverable", caseId }` and nothing ran it. So a person
 * approved and the work item stayed open. This is what runs it.
 *
 * Two things happen on the deciding transaction, in this order.
 *
 * The decision is counted on the rule behind the approval. Approved counts one clean approval. Rejected and
 * revision requested count one change asked and set the clean count back to zero. The offer to hold a sample rests
 * on that count. A system approval, when nobody answered in time, counts nothing: no person decided.
 *
 * Then an approval runs the act. `send_out` marks the deliverable task done through `tasks.sendOutWithin`.
 * `publish_deliverable` closes the work item through
 * `pipelines.resolveCaseWithin`, which is the same close `POST /cases/{id}/resolve` performs. Neither calls
 * `ruleHolds.guard`. The route calls the guard, and a guard here would open a second approval for the act a person
 * has just approved. The guard also allows anybody but an agent, and the person deciding is signed in.
 *
 * The act runs inside a savepoint. An act that throws rolls back to the savepoint and nothing else: the row
 * still reads approved, `effect_state` reads `failed`, and `effect_error` carries the sentence. A failed act
 * never leaves the row reading approved with nothing said about it.
 */
export function createApprovalEffects(deps: ApprovalEffectsDeps) {
  /**
   * The words on the work item's timeline. The subject of a rule's approval names the act, as `Send out the short video`.
   * A system approval carries its reason in the decision note, so the timeline says why the act went.
   */
  function resolutionOf(act: string | null, note: string | null, by: Actor): string {
    const why = by.kind === "system" && note ? note : "A person approved it.";
    return act === null ? why : `${act}. ${why}`;
  }

  /** The approval as the request shape, so both stores settle through one path until Task 3.18 drops approvals. */
  const requestOf = (approval: Approval): RequestToSettle => ({
    id: approval.id,
    effect: null,
    ruleId: typeof approval.payload.ruleId === "string" ? approval.payload.ruleId : null,
    action: approval.subject.kind === "task_action" ? approval.subject.action : null,
    note: approval.decisionNote,
  });

  /**
   * Count the decision on the rule the approval came from.
   *
   * The rule's id is in the payload the hold wrote, so the count needs no second read of the work item. A count
   * runs whatever the act then does: the number records what the person decided about the work, and an act that
   * failed afterwards is not a change the person asked for.
   */
  async function count(tx: Tx, companyId: string, ruleId: string | null, next: ApprovalDecision, by: Actor): Promise<void> {
    if (ruleId === null || by.kind === "system") return;
    const counted = await deps.ruleHolds.recordDecisionWithin(tx, companyId, ruleId, next === "approved" ? "clean" : "change");
    if (counted) deps.log.info("a decision counted on a rule", { companyId, ruleId: counted.id, cleanInARow: counted.cleanInARow, changesAsked: counted.changesAsked });
  }

  async function settleWithin(tx: Tx, companyId: string, approval: Approval, next: ApprovalDecision, by: Actor): Promise<EffectOutcome> {
    const request = requestOf(approval);
    await count(tx, companyId, request.ruleId, next, by);
    const effect = approval.effect;
    // A revision keeps the act waiting: the requester may resubmit it, and a person may then approve it.
    if (effect === null || next === "revision_requested") return { effectState: "pending", effectError: null };
    // A rejection is final. The act did not happen and nobody will run it, so the row says so in words.
    if (next === "rejected") return { effectState: "failed", effectError: "A person refused it, so the act did not happen." };
    try {
      await tx.transaction(async (inner) => {
        // Each kind has its branch. A new kind fails to compile here until it has one.
        switch (effect.kind) {
          case "publish_deliverable":
            await deps.pipelines.resolveCaseWithin(inner, companyId, effect.caseId, resolutionOf(request.action, request.note, by), by);
            break;
          case "send_out":
            await deps.tasks.sendOutWithin(inner, companyId, effect.taskId, resolutionOf(request.action, request.note, by), by);
            break;
        }
      });
      deps.log.info("an approval did the act it carried", { companyId, approvalId: approval.id, ...effect });
      return { effectState: "done", effectError: null };
    } catch (err) {
      const sentence = err instanceof Error && err.message !== "" ? err.message : "The act failed.";
      deps.log.warn("an approval was approved and the act failed", { companyId, approvalId: approval.id, ...effect, reason: sentence });
      return { effectState: "failed", effectError: sentence };
    }
  }

  /**
   * Part 3, Task 3.14: a decision on an `approve` request, on the deciding transaction.
   *
   * The same two steps as an approval. The decision counts on the rule first. Then a yes runs the act inside a
   * savepoint, so an act that throws leaves the decision written and says why in `effectError`.
   */
  async function settleRequestWithin(tx: Tx, companyId: string, request: RequestToSettle, next: ApprovalDecision, by: Actor): Promise<EffectOutcome> {
    await count(tx, companyId, request.ruleId, next, by);
    const effect = request.effect;
    if (effect === null || next === "revision_requested") return { effectState: "pending", effectError: null };
    const refused = { effectState: "failed" as const, effectError: "A person refused it, so the act did not happen." };
    if (next === "rejected") {
      // A refused hire is declined, so the waiting agent is retired and gives up its key. Nothing else runs on a no.
      if (effect.kind === "hire_agent") {
        try {
          await tx.transaction((inner) => deps.agents.decideHireWithin(inner, companyId, effect.agentId, "rejected", by));
        } catch (err) {
          deps.log.warn("a refused hire was not declined", { companyId, interactionId: request.id, agentId: effect.agentId, reason: err instanceof Error ? err.message : String(err) });
        }
      }
      return refused;
    }
    try {
      await tx.transaction(async (inner) => {
        switch (effect.kind) {
          case "send_out":
            await deps.tasks.sendOutWithin(inner, companyId, effect.taskId, resolutionOf(request.action, request.note, by), by);
            break;
          case "complete_task":
            if (!(await deps.tasks.doneWithin(inner, companyId, effect.taskId, resolutionOf(request.action, request.note, by), by))) throw new Error("That task is already closed, so it was not marked done.");
            break;
          case "hire_agent":
            await deps.agents.decideHireWithin(inner, companyId, effect.agentId, "approved", by);
            break;
          // The tool layer makes a held call outside this transaction, because the call goes upstream. The
          // interaction service hands it over before it gets here.
          case "run_tool_call":
            throw new Error("A held tool call is made by the tool layer, not here.");
        }
      });
      deps.log.info("a request did the act it carried", { companyId, interactionId: request.id, ...effect });
      return { effectState: "done", effectError: null };
    } catch (err) {
      const sentence = err instanceof Error && err.message !== "" ? err.message : "The act failed.";
      deps.log.warn("a request was approved and the act failed", { companyId, interactionId: request.id, ...effect, reason: sentence });
      return { effectState: "failed", effectError: sentence };
    }
  }

  return { settleWithin, settleRequestWithin };
}

export type ApprovalEffects = ReturnType<typeof createApprovalEffects>;
