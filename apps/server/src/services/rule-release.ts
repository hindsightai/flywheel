import type { Executor } from "@hindsight-os/db";
import type { ActKind, ApprovePayload, RequestEffect } from "@hindsight-os/shared";
import type { InteractionRow } from "../repos/interactions";
import { findTask } from "../repos/tasks";
import { actHold, ASKER_NO_LONGER_LEADS, cancelHold, createHold, retireAskerLeads, retireHold } from "./held-acts";
import { findAgent } from "../repos/agents";
import { planHold } from "./plans";
import { holdsHire, pullActHold, taskHold } from "./rule-holds";
import { skillChangeRule } from "./skills";

/**
 * What holds a waiting request now, after a rule changed.
 *
 * `rule` names the rule that holds the act now. `none` says that nothing holds it, so the request can be approved.
 * `tool_setting` says that no rule holds a tool call, but a tool setting of the person still asks. `blocked` says that
 * a tool setting now blocks the call, or that the act cannot happen now, so the request is refused. `reason` says why,
 * when it is not a tool setting. `unknown` says that the server cannot read the act
 * again, so the request stays as it is.
 */
export type HoldNow =
  | { kind: "rule"; rule: { id: string; text: string; act: string | null } }
  | { kind: "none" }
  | { kind: "tool_setting" }
  | { kind: "blocked"; reason?: string }
  | { kind: "unknown" };

/** The tool layer reads a held call again. It holds the sealed arguments, so only it can run the hold check. */
export interface HeldCallCheck {
  holdNowWithin(tx: Executor, companyId: string, toolActionRequestId: string): Promise<HoldNow>;
}

/** Reads the hold of one waiting request again, on the caller's transaction. */
export type HoldNowCheck = (tx: Executor, companyId: string, row: InteractionRow) => Promise<HoldNow>;

const ruleNow = (rule: { id: string; text: string; act?: string | null } | null): HoldNow => (rule ? { kind: "rule", rule: { id: rule.id, text: rule.text, act: rule.act ?? null } } : { kind: "none" });

/**
 * Part C5b: the acts each case of `createHoldNow` reads. A held tool call reads the delete hold and the hold on a new
 * kind of act. `complete_task` is a review an agent asked for, so no rule holds it. A test keeps this list and
 * `SERVER_HELD_ACTS` the same.
 */
export const ACTS_HOLD_NOW_READS = {
  send_out: ["send_out_deliverable", "approve_preview"],
  complete_task: [],
  run_tool_call: ["delete_outside", "new_kind_of_act"],
  hire_agent: ["hire_agent"],
  accept_plan: ["accept_plan"],
  write_skill: ["change_skill"],
  merge_pull_request: ["merge_pull_request"],
  close_pull_request: ["close_pull_request"],
  cancel_task: ["cancel_task"],
  change_testing: ["change_testing"],
  choose_repository: ["choose_repository"],
  retire_agent: ["retire_agent"],
  create_function: ["create_function"],
} as const satisfies Record<RequestEffect["kind"], readonly ActKind[]>;

/**
 * Each act asks the same check its hold asked. The check reads the rules as they are on the caller's transaction, so a
 * rule change sees its own new row.
 */
export function createHoldNow(deps: { heldCalls: { current: HeldCallCheck | null } }): HoldNowCheck {
  return async (tx, companyId, row) => {
    const payload = row.payload as unknown as ApprovePayload;
    const effect = payload.effect;
    if (!effect) return { kind: "unknown" };
    switch (effect.kind) {
      case "send_out": {
        const task = await findTask(tx, companyId, effect.taskId);
        if (!task) return { kind: "unknown" };
        return ruleNow(await taskHold(tx, companyId, task, payload.previewWorkProductId ? "approve_preview" : "send_out_deliverable"));
      }
      case "merge_pull_request":
      case "close_pull_request": {
        const task = await findTask(tx, companyId, effect.taskId);
        if (!task) return { kind: "unknown" };
        return ruleNow(await pullActHold(tx, companyId, task, effect.kind));
      }
      case "accept_plan":
        return ruleNow(await planHold(tx, companyId, effect.businessFunctionId));
      case "hire_agent": {
        if (!row.requestedByAgentId) return { kind: "unknown" };
        const hold = await holdsHire(tx, { companyId, agentId: row.requestedByAgentId, taskId: row.taskId });
        return ruleNow(hold ? { id: hold.ruleId, text: hold.text } : null);
      }
      case "write_skill":
        return ruleNow((await skillChangeRule(tx, companyId, effect.teamId))?.rule ?? null);
      case "cancel_task": {
        const task = await findTask(tx, companyId, effect.taskId);
        if (!task) return { kind: "unknown" };
        return ruleNow(await cancelHold(tx, companyId, task, effect.agentId));
      }
      case "change_testing":
      case "choose_repository":
        return ruleNow(await actHold(tx, companyId, effect.businessFunctionId, effect.kind));
      case "retire_agent": {
        const target = await findAgent(tx, companyId, effect.retireAgentId);
        if (!target) return { kind: "unknown" };
        if (!(await retireAskerLeads(tx, companyId, target, effect.agentId))) return { kind: "blocked", reason: ASKER_NO_LONGER_LEADS };
        return ruleNow(await retireHold(tx, companyId, target));
      }
      case "create_function":
        return ruleNow(await createHold(tx, companyId, effect.agentId));
      case "run_tool_call":
        return deps.heldCalls.current ? deps.heldCalls.current.holdNowWithin(tx, companyId, effect.toolActionRequestId) : { kind: "unknown" };
      default:
        return { kind: "unknown" };
    }
  };
}
