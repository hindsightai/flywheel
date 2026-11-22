import type { Executor } from "@hindsight-os/db";
import type { ActKind, ApprovePayload, RequestEffect } from "@hindsight-os/shared";
import type { InteractionRow } from "../repos/interactions";
import { findTask } from "../repos/tasks";
import { actHold, ASKER_NO_LONGER_LEADS, cancelHold, creationHold, retireAskerLeads, retireHold } from "./held-acts";
import { findAgent } from "../repos/agents";
import { NO_RULES } from "../repos/rules";
import { planHold } from "./plans";
import { holdsHire, placeOfRequest, pullActHold, taskHold } from "./rule-holds";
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
  | { kind: "rule"; rule: { id: string; text: string; act: string | null }; samplePlace?: number | null }
  | { kind: "none" }
  | { kind: "tool_setting" }
  | { kind: "blocked"; reason?: string }
  | { kind: "unknown" };

/** The tool layer reads a held call again. It holds the sealed arguments, so only it can run the hold check. */
export interface HeldCallCheck {
  holdNowWithin(tx: Executor, companyId: string, toolActionRequestId: string, read?: HoldRead): Promise<HoldNow>;
}

/**
 * How a check reads the hold. `ignoreRuleIds` names the rule rows it leaves out: a read of what a stop lets go ahead
 * leaves out the rule it would stop. `readOnly` takes no lock, so a read never waits on a decision or a rule change.
 * `personAllowOnly` keeps a tool call waiting unless a person's row allows it. A default that changed is no yes.
 */
export interface HoldRead {
  ignoreRuleIds: ReadonlySet<string>;
  readOnly: boolean;
  personAllowOnly?: boolean;
}

/** The read a release makes: every rule as it is now, with the locks it needs. */
const RELEASE_READ: HoldRead = { ignoreRuleIds: NO_RULES, readOnly: false };
/** Task A7: the read the start of the server makes. Only a person's Allow lets a waiting tool call go. */
export const START_READ: HoldRead = { ignoreRuleIds: NO_RULES, readOnly: false, personAllowOnly: true };

/** Reads the hold of one waiting request again, on the caller's transaction. */
export type HoldNowCheck = (tx: Executor, companyId: string, row: InteractionRow, read?: HoldRead) => Promise<HoldNow>;

/** The rule that holds the act now. A sampled rule also gives the place of the act, so a request with no place keeps the one it took. */
const ruleNow = (rule: { id: string; text: string; act?: string | null; samplePlace?: number | null } | null): HoldNow =>
  rule ? { kind: "rule", rule: { id: rule.id, text: rule.text, act: rule.act ?? null }, ...(rule.samplePlace !== undefined ? { samplePlace: rule.samplePlace } : {}) } : { kind: "none" };

/** The place of a waiting request, as this read may take it. */
const placeIn = (row: InteractionRow, read: HoldRead) => placeOfRequest(row.payload, read.readOnly);

type EffectOf<K extends RequestEffect["kind"]> = Extract<RequestEffect, { kind: K }>;

/** One kind of held act: the act kinds its check reads, and the check. */
interface HoldCheck<K extends RequestEffect["kind"]> {
  acts: readonly ActKind[];
  check(tx: Executor, companyId: string, row: InteractionRow, effect: EffectOf<K>, heldCalls: HeldCallCheck | null, read: HoldRead): Promise<HoldNow>;
}

/** The payload of a waiting request, as its hold wrote it. */
const payloadOf = (row: InteractionRow) => row.payload as unknown as ApprovePayload;

/**
 * Part C5b: the hold check of each kind of request effect, with the act kinds it reads. Each check asks what its hold
 * asked. Every effect kind must have an entry, so a new kind of hold fails the build until it has one. `SERVER_HELD_ACTS`
 * must list the same acts, and a test keeps the two the same. A held tool call reads the delete hold and the hold on a
 * new kind of act. `complete_task` is a review an agent asked for, so no rule holds it.
 */
export const HOLD_NOW_CHECKS: { [K in RequestEffect["kind"]]: HoldCheck<K> } = {
  send_out: {
    acts: ["send_out_deliverable", "approve_preview"],
    async check(tx, companyId, row, effect, _heldCalls, read) {
      const task = await findTask(tx, companyId, effect.taskId);
      if (!task) return { kind: "unknown" };
      return ruleNow(await taskHold(tx, companyId, task, payloadOf(row).previewWorkProductId ? "approve_preview" : "send_out_deliverable", read.ignoreRuleIds));
    },
  },
  complete_task: { acts: [], check: async () => ({ kind: "unknown" }) },
  run_tool_call: {
    acts: ["delete_outside", "new_kind_of_act"],
    check: async (tx, companyId, _row, effect, heldCalls, read) => (heldCalls ? heldCalls.holdNowWithin(tx, companyId, effect.toolActionRequestId, read) : { kind: "unknown" }),
  },
  hire_agent: {
    acts: ["hire_agent"],
    async check(tx, companyId, row, _effect, _heldCalls, read) {
      if (!row.requestedByAgentId) return { kind: "unknown" };
      const hold = await holdsHire(tx, { companyId, agentId: row.requestedByAgentId, taskId: row.taskId, place: placeIn(row, read), ignore: read.ignoreRuleIds });
      return ruleNow(hold ? { id: hold.ruleId, text: hold.text, samplePlace: hold.samplePlace } : null);
    },
  },
  accept_plan: { acts: ["accept_plan"], check: async (tx, companyId, _row, effect, _heldCalls, read) => ruleNow(await planHold(tx, companyId, effect.businessFunctionId, read.ignoreRuleIds)) },
  write_skill: { acts: ["change_skill"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow((await skillChangeRule(tx, companyId, effect.teamId, placeIn(row, read), read.ignoreRuleIds))?.rule ?? null) },
  merge_pull_request: { acts: ["merge_pull_request"], check: (tx, companyId, _row, effect, _heldCalls, read) => pullActNow(tx, companyId, effect.taskId, "merge_pull_request", read) },
  close_pull_request: { acts: ["close_pull_request"], check: (tx, companyId, _row, effect, _heldCalls, read) => pullActNow(tx, companyId, effect.taskId, "close_pull_request", read) },
  cancel_task: {
    acts: ["cancel_task"],
    async check(tx, companyId, row, effect, _heldCalls, read) {
      const task = await findTask(tx, companyId, effect.taskId);
      if (!task) return { kind: "unknown" };
      return ruleNow(await cancelHold(tx, companyId, task, effect.agentId, placeIn(row, read), read.ignoreRuleIds));
    },
  },
  change_testing: { acts: ["change_testing"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "change_testing", placeIn(row, read), read.ignoreRuleIds)) },
  change_pacing: { acts: ["change_pacing"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "change_pacing", placeIn(row, read), read.ignoreRuleIds)) },
  set_goal: { acts: ["set_goal"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "set_goal", placeIn(row, read), read.ignoreRuleIds)) },
  decide_goal: { acts: ["decide_goal"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "decide_goal", placeIn(row, read), read.ignoreRuleIds)) },
  schedule_work: { acts: ["schedule_work"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "schedule_work", placeIn(row, read), read.ignoreRuleIds)) },
  change_north_star: { acts: ["change_north_star"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "change_north_star", placeIn(row, read), read.ignoreRuleIds)) },
  keep_page: { acts: ["keep_page"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "keep_page", placeIn(row, read), read.ignoreRuleIds)) },
  decide_hypothesis: { acts: ["decide_hypothesis"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "decide_hypothesis", placeIn(row, read), read.ignoreRuleIds)) },
  choose_repository: { acts: ["choose_repository"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await actHold(tx, companyId, effect.businessFunctionId, "choose_repository", placeIn(row, read), read.ignoreRuleIds)) },
  retire_agent: {
    acts: ["retire_agent"],
    async check(tx, companyId, row, effect, _heldCalls, read) {
      const target = await findAgent(tx, companyId, effect.retireAgentId);
      if (!target) return { kind: "unknown" };
      if (!(await retireAskerLeads(tx, companyId, target, effect.agentId))) return { kind: "blocked", reason: ASKER_NO_LONGER_LEADS };
      return ruleNow(await retireHold(tx, companyId, target, placeIn(row, read), read.ignoreRuleIds));
    },
  },
  // An install hires a team, so a hire rule holds it when no creation rule does.
  // Part E, Task E3b: the server asks for this fix itself. No rule holds it.
  turn_on_shell_network: { acts: [], check: async () => ({ kind: "unknown" }) },
  create_function: { acts: ["create_function", "hire_agent"], check: async (tx, companyId, row, effect, _heldCalls, read) => ruleNow(await creationHold(tx, companyId, effect.agentId, effect.create.what, placeIn(row, read), read.ignoreRuleIds)) },
};

/** The rule that holds a merge or a close of this task's pull request now. */
async function pullActNow(tx: Executor, companyId: string, taskId: string, act: "merge_pull_request" | "close_pull_request", read: HoldRead): Promise<HoldNow> {
  const task = await findTask(tx, companyId, taskId);
  if (!task) return { kind: "unknown" };
  return ruleNow(await pullActHold(tx, companyId, task, act, read.ignoreRuleIds));
}

/**
 * Each act asks the same check its hold asked. The check reads the rules as they are on the caller's transaction, so a
 * rule change sees its own new row.
 */
export function createHoldNow(deps: { heldCalls: { current: HeldCallCheck | null } }): HoldNowCheck {
  return async (tx, companyId, row, read = RELEASE_READ) => {
    const effect = payloadOf(row).effect;
    if (!effect) return { kind: "unknown" };
    const entry = HOLD_NOW_CHECKS[effect.kind] as HoldCheck<typeof effect.kind> | undefined;
    if (!entry) return { kind: "unknown" };
    return (entry.check as (tx: Executor, companyId: string, row: InteractionRow, effect: RequestEffect, heldCalls: HeldCallCheck | null, read: HoldRead) => Promise<HoldNow>)(tx, companyId, row, effect, deps.heldCalls.current, read);
  };
}
