import type { Tx } from "@hindsight-os/db";
import type { Actor, Approval, ApprovalEffectState, ApprovalStatus } from "@hindsight-os/shared";
import type { Logger } from "../log";
import type { PipelineService } from "./pipelines";
import type { StopService } from "./stops";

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

export interface ApprovalEffectsDeps {
  log: Logger;
  pipelines: Pick<PipelineService, "resolveCaseWithin">;
  stops: Pick<StopService, "recordDecisionWithin">;
}

/**
 * Saying yes does the act.
 *
 * P5.1 opened an approval carrying `{ kind: "publish_deliverable", caseId }` and nothing ran it. So a person
 * approved and the work item stayed open. This is what runs it.
 *
 * Two things happen on the deciding transaction, in this order.
 *
 * The decision is counted on the stop behind the approval. Approved counts one clean approval; rejected and
 * revision requested count one change asked and set the clean count back to zero. The offer to loosen rests on
 * that count, so a decision that counted nothing would be a decision the offer cannot rest on.
 *
 * Then an approval runs the act. `publish_deliverable` closes the work item through
 * `pipelines.resolveCaseWithin`, which is the same close `POST /cases/{id}/resolve` performs. It never calls
 * `stops.guard`. The route calls the guard, and a guard here would open a second approval for the act a person
 * has just approved. The guard also allows anybody but an agent, and the person deciding is signed in.
 *
 * The act runs inside a savepoint. An act that throws rolls back to the savepoint and nothing else: the row
 * still reads approved, `effect_state` reads `failed`, and `effect_error` carries the sentence. A failed act
 * never leaves the row reading approved with nothing said about it.
 */
export function createApprovalEffects(deps: ApprovalEffectsDeps) {
  /** The words on the work item's timeline. The subject of a stop's approval names the act, as `Publish to YouTube`. */
  function resolutionOf(approval: Approval): string {
    const act = approval.subject.kind === "task_action" ? approval.subject.action : null;
    return act === null ? "A person approved it." : `${act}. A person approved it.`;
  }

  /**
   * Count the decision on the stop the approval came from.
   *
   * The stop's id is in the payload the stop wrote, so the count needs no second read of the work item. A count
   * runs whatever the act then does: the number records what the person decided about the work, and an act that
   * failed afterwards is not a change the person asked for.
   */
  async function count(tx: Tx, companyId: string, approval: Approval, next: ApprovalDecision): Promise<void> {
    const stopId = approval.payload.stopId;
    if (typeof stopId !== "string") return;
    const counted = await deps.stops.recordDecisionWithin(tx, companyId, stopId, next === "approved" ? "clean" : "change");
    if (counted) deps.log.info("a decision counted on a stop", { companyId, stopId, actKey: counted.actKey, cleanInARow: counted.cleanInARow, changesAsked: counted.changesAsked });
  }

  async function settleWithin(tx: Tx, companyId: string, approval: Approval, next: ApprovalDecision, by: Actor): Promise<EffectOutcome> {
    await count(tx, companyId, approval, next);
    const effect = approval.effect;
    // A revision keeps the act waiting: the requester may resubmit it, and a person may then approve it.
    if (effect === null || next === "revision_requested") return { effectState: "pending", effectError: null };
    // A rejection is final. The act did not happen and nobody will run it, so the row says so in words.
    if (next === "rejected") return { effectState: "failed", effectError: "A person refused it, so the act did not happen." };
    try {
      await tx.transaction(async (inner) => {
        // One shape so far. A second kind gets a branch here, and the switch fails to compile until it has one.
        switch (effect.kind) {
          case "publish_deliverable":
            await deps.pipelines.resolveCaseWithin(inner, companyId, effect.caseId, resolutionOf(approval), by);
            break;
        }
      });
      deps.log.info("an approval did the act it carried", { companyId, approvalId: approval.id, kind: effect.kind, caseId: effect.caseId });
      return { effectState: "done", effectError: null };
    } catch (err) {
      const sentence = err instanceof Error && err.message !== "" ? err.message : "The act failed.";
      deps.log.warn("an approval was approved and the act failed", { companyId, approvalId: approval.id, kind: effect.kind, caseId: effect.caseId, reason: sentence });
      return { effectState: "failed", effectError: sentence };
    }
  }

  return { settleWithin };
}

export type ApprovalEffects = ReturnType<typeof createApprovalEffects>;
