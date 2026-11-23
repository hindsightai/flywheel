import { and, eq } from "drizzle-orm";
import { newId, toolApplications, toolConnections, type Database, type Executor } from "@hindsight-os/db";
import { EFFECT_MESSAGE, HINDSIGHT_OS_GUARDRAILS, PREVIEW_HAS_NO_TIME_LIMIT, RULE_CANNOT_ALLOW_A_TOOL, SERVER_HELD_ACTS, actsThatCannotBeUndone, effectFits, readsAsPermission, settingFits, type ActKind, type Actor, type ApprovePayload, type Rule, type RuleChange, type RuleHolding, type RuleCreateInput, type RuleQuote, type RuleEffect, type RuleSetting, type RuleSource, type RuleStatus, type RuleTool } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";
import { lockCompany } from "../repos/companies";
import { actingNow, findInteraction, functionOfRequest, listPendingHeldBy, lockInteraction, lockRequestsHeldBy, lockToolCallRequests, updateInteraction } from "../repos/interactions";
import { findTeam } from "../repos/teams";
import * as repo from "../repos/rules";
import type { InteractionService } from "./interactions";
import type { HoldNowCheck } from "./rule-release";
import { quoteRule, withLiveOffers, withOffers } from "./rule-holds";
import { insertAuditEvent } from "../repos/tool-audit-events";
import { setPermission } from "./tool-permissions";

export interface RuleServiceDeps {
  db: Database;
  log: Logger;
  /** A request that no rule holds after a change is approved through the same path as a person's yes. */
  requests?: Pick<InteractionService, "releaseByRule"> | undefined;
  /** Reads the hold of a waiting request again. The checks act through services built after this one, so `app.ts` fills it in. */
  holdNow?: { current: HoldNowCheck | null } | undefined;
  /** What a change of a person rule does after the commit. The person rules are built after this service, so `app.ts` fills it in. */
  personRules?: { current: PersonRuleHooks | null } | undefined;
}

/**
 * Plan Part C, Task C4: the work after the commit when a person edits, removes or restores a person rule. Each
 * method never throws.
 */
export interface PersonRuleHooks {
  /** The key of the rule that this row belongs to: the id of the first row of its chain. */
  ruleKeyOf(companyId: string, ruleId: string): Promise<string | null>;
  /** The bank holds the directive of the rule when it is active, and none when it is not. */
  syncDirective(companyId: string, key: string): Promise<void>;
  /** The current row of a person rule is retained as `rule:<key>:v<n>`. */
  retainCurrent(companyId: string, key: string, personId: string): Promise<void>;
  /** The bank deletes each `rule:<key>:v<n>` document up to the version of the dropped row. A rule that is active again keeps them. */
  forgetRule(companyId: string, key: string, droppedVersion: number): Promise<void>;
  /** Every skill amendment of the rule is marked `removed`. */
  removeSkillAmendments(companyId: string, key: string): Promise<void>;
  /** Every `removed` skill amendment of the rule whose quote is still in the skill is marked `active` again. */
  restoreSkillAmendments(companyId: string, key: string): Promise<void>;
  /** Plan Part D, Task D2: the sweep checks the rule again, and the caller does not wait for it. The old amendments stay live until the new reflect answers. */
  resweepRule(companyId: string, key: string): Promise<void>;
}

/** What a rule change hands its caller: the requests to approve, and the requests to refuse with the reason, after the commit. */
interface Release {
  approve: string[];
  refuse: Array<{ id: string; reason: string }>;
}

/** The reason on a rule that a later note replaced. */
export const REPLACED_BY_NOTE = "A later note of the person replaced this rule.";

/** The note on a request that a drop released. The task's timeline and the request say it. */
export const RULE_REMOVED = "The rule was removed, so the request was approved.";
/** Task A5: the note on a request that the person let go when they set its tool to Allow. */
export const TOOL_ALLOWED = "The person set this tool to Allow, so the request was approved.";
/** The note on a request that the start of the server let go, because the tool's setting allows the call now. */
export const SETTING_ALLOWS = "The tool's setting allows this call now, so the request was approved.";/** The note on a request that a change of the rule released. */
export const RULE_CHANGED = "The rule changed and no longer holds this act, so the request was approved.";
/** The words on a held tool call that a tool setting still holds after the rule let it go. */
const TOOL_SETTING_HOLDS = "A tool setting asks a person before this call runs.";
/** The reason on a held tool call that a tool setting blocks now, after the rule let it go. */
export const TOOL_SETTING_BLOCKS = "The rule no longer holds this call, but a tool setting blocks the tool. The call was not made.";
/** The words on a request whose yes was being carried out when its rule went. */
export const RULE_GONE_WHILE_ACTING = "The rule was removed while a yes was being carried out. If the act did not happen, approve or decline it.";

/** The act of a request in words, for the sentence that says why a release did not happen. */
function actOf(payload: ApprovePayload): string {
  switch (payload.effect?.kind) {
    case "merge_pull_request":
      return "the merge";
    case "close_pull_request":
      return "the close";
    case "run_tool_call":
      return "the call";
    case "hire_agent":
      return "the hire";
    case "accept_plan":
      return "the acceptance of the plan";
    case "write_skill":
      return "the skill change";
    case "cancel_task":
      return "the cancel";
    case "change_testing":
      return "the change of testing";
    case "change_pacing":
      return "the change of the pacing";
    case "change_north_star":
      return "the change of the north star";
    case "set_goal":
      return "the goal";
    case "decide_goal":
      return "the end of the goal";
    case "schedule_work":
      return "the change of the schedule";
    case "decide_hypothesis":
      return "the decision on the hypothesis";
    case "keep_page":
      return "the change of the team page";
    case "choose_repository":
      return "the pick of the repository";
    case "retire_agent":
      return "the retirement";
    case "create_function":
      return "the creation";
    default:
      return "the approval";
  }
}

/** What a new rule holds. The install writes rules with the source `entry` or `guardrail` through `createWithin`. */
export interface NewRule {
  businessFunctionId: string | null;
  text: string;
  reason: string | null;
  act: ActKind | null;
  setting: RuleSetting | null;
  /** Left out, the rule is a hold. */
  effect?: RuleEffect;
  /** The tool an allow rule lets through. Left out, the rule names no tool. */
  tool?: RuleTool | null;
  source: RuleSource;
  status: RuleStatus;
  /** Part C: the scope, the check, the quotes and the replaced key of a person's rule. Left out, each is empty. */
  stageKey?: string | null;
  roleKey?: string | null;
  checkQuestion?: string | null;
  quotes?: RuleQuote[];
  supersedesRuleKey?: string | null;
}

/** Two settings are the same when each of their keys holds the same value. No setting and an empty one are the same. */
function sameSetting(a: RuleSetting | null, b: RuleSetting | null): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<keyof RuleSetting>;
  return [...keys].every((key) => a?.[key] === b?.[key]);
}

/** Two tools are the same when each of their keys holds the same value. No tool on either side is the same. */
function sameTool(a: RuleTool | null, b: RuleTool | null): boolean {
  if (!a || !b) return !a && !b;
  return a.applicationKey === b.applicationKey && a.connectionId === b.connectionId && a.toolName === b.toolName;
}

/** Task A5: the reason on an allow proposal that the person accepted. The yes set the tool to Allow, so no rule is kept. */
export const TOOL_SET_TO_ALLOW = "The person accepted this. The tool is set to Allow on the Tools page.";

/** Task A5: the 409 for an allow proposal of an application that has no connection. A permission names a connection. */
const NO_CONNECTION_TO_ALLOW = "This organization has no connection of that application, so the tool cannot be set to Allow.";

/** The 400 an agent gets when its sentence lets the team act without asking, but the proposal holds the act. */
export const PERMISSION_AS_HOLD =
  "This rule lets the team act without asking, but it holds the act. Propose it with effect allow and name the tool. Use effect hold only for a limit.";

/** The row as the API shape, with the offer to hold a sample worked out from the settings. */
const toRule = async (tx: Executor, companyId: string, row: repo.RuleRow): Promise<Rule> => (await withOffers(tx, companyId, [row]))[0]!;

/** One rule as a route answers it, with live offers. See `withLiveOffers`. */
const liveRule = async (db: Executor, companyId: string, rule: Rule): Promise<Rule> => (await withLiveOffers(db, companyId, [rule]))[0]!;

/** Task C2: the acts of the "Hindsight OS" group of the Tools page. Only their guardrails come back by a restore. */
const HINDSIGHT_OS_ACTS: ReadonlySet<ActKind> = new Set(HINDSIGHT_OS_GUARDRAILS.map((guardrail) => guardrail.act));

/**
 * Task C2: the guardrail of the "Hindsight OS" group that a new rule writes again, or undefined. The rule must be a
 * hold with the guardrail's act and its exact sentence, and no setting and no tool. A group guardrail has no setting.
 */
function groupGuardrailOf(body: RuleCreateInput): (typeof HINDSIGHT_OS_GUARDRAILS)[number] | undefined {
  if ((body.effect ?? "hold") !== "hold" || body.tool || body.setting) return undefined;
  return HINDSIGHT_OS_GUARDRAILS.find((guardrail) => guardrail.act === body.act && guardrail.text === body.text.trim() && guardrail.setting === undefined);
}

/** The most proposals one agent may have waiting for the person. */
export const MAX_OPEN_PROPOSALS = 5;

/** The 409 an agent gets on a proposal over the limit. */
export const TOO_MANY_PROPOSALS = `You have ${MAX_OPEN_PROPOSALS} rules waiting for the person. Wait for an answer before you propose more.`;

/** A blank reason is no reason. */
const reasonOf = (reason: string | null | undefined): string | null => (reason?.trim() ? reason.trim() : null);

/**
 * Rules: one sentence from the person that every agent obeys until the person changes it.
 *
 * Only a person creates, changes, drops or accepts a rule. An agent proposes one, and the proposal waits for a
 * person. The routes hold who may call what. This service holds the history.
 *
 * A change never edits a row. It writes a new row that names the old one, and it retires the old one. A drop
 * and an accept are changes too. So the history of a rule is its chain of rows, oldest first.
 */
export function createRuleService(deps: RuleServiceDeps) {
  const { db, log } = deps;

  function ruleOr404(row: repo.RuleRow | null, id: string): repo.RuleRow {
    if (!row) throw new NotFoundError("This organization has no rule with that id", { ruleId: id });
    return row;
  }

  async function functionOr404(tx: Executor, companyId: string, businessFunctionId: string | null | undefined): Promise<string | null> {
    if (!businessFunctionId) return null;
    const found = await findFunction(tx, companyId, businessFunctionId);
    if (!found) throw new NotFoundError("This organization has no business function with that id", { businessFunctionId });
    return found.id;
  }

  /** Write the first row of a rule, on the caller's transaction. */
  async function createWithin(tx: Executor, companyId: string, rule: NewRule, actor: Actor): Promise<Rule> {
    const row = await repo.insertRule(tx, {
      id: newId(),
      companyId,
      businessFunctionId: rule.businessFunctionId,
      text: rule.text,
      reason: rule.reason,
      act: rule.act,
      setting: rule.setting,
      effect: rule.effect ?? "hold",
      tool: rule.tool ?? null,
      source: rule.source,
      status: rule.status,
      stageKey: rule.stageKey ?? null,
      roleKey: rule.roleKey ?? null,
      checkQuestion: rule.checkQuestion ?? null,
      quotes: rule.quotes ?? [],
      supersedesRuleKey: rule.supersedesRuleKey ?? null,
      createdByKind: actor.kind,
      createdById: actor.id,
    });
    return toRule(tx, companyId, row);
  }

  /**
   * Replace the current row of a rule with a new row, on the caller's transaction.
   *
   * A row that a later row replaced is refused with 409, and so is a dropped rule. The trust count moves to the
   * new row when the act and the effect stay the same. A new act or a new effect starts its count at zero, and so
   * does a drop. The scope, the check, the count and the quotes move to the new row. Only a repeat of the person
   * sets a new count and new quotes.
   */
  async function replaceWithin(
    tx: Executor,
    companyId: string,
    id: string,
    actor: Actor,
    next: (old: repo.RuleRow) => Required<Pick<NewRule, "effect" | "tool">> & Pick<NewRule, "text" | "reason" | "act" | "setting" | "source" | "status"> & { timesSaid?: number; quotes?: RuleQuote[]; stageKey?: string | null; roleKey?: string | null; checkQuestion?: string | null },
    trust: "carry" | "reset" = "carry",
    options: { fromDropped?: boolean } = {},
  ): Promise<Rule> {
    const old = ruleOr404(await repo.findRule(tx, companyId, id), id);
    if (old.retiredAt) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId: id });
    // Only a restore replaces a dropped row.
    if (old.status === "dropped" && !options.fromDropped) throw new ConflictError("This rule was dropped. Write a new rule.", { ruleId: id });
    const { timesSaid, quotes, stageKey, roleKey, checkQuestion, ...values } = next(old);
    const now = new Date();
    // The guard on `retired_at` makes a second change of the same row fail here, and not split the history.
    const retired = await repo.retireRule(tx, companyId, old.id, now);
    if (!retired) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId: id });
    // The counts come from the row the retire returned. A decision counted after the first read is not lost.
    const carry = trust === "carry" && values.act === retired.act && values.effect === retired.effect;
    const row = await repo.insertRule(tx, {
      id: newId(),
      companyId,
      businessFunctionId: old.businessFunctionId,
      ...values,
      cleanInARow: carry ? retired.cleanInARow : 0,
      changesAsked: carry ? retired.changesAsked : 0,
      lastOfferedAt: carry ? retired.lastOfferedAt : null,
      lastApprovedTool: carry ? retired.lastApprovedTool : null,
      // Part C: an accept or a drop keeps the scope, the check, the count and the quotes. An edit can set the scope and the check.
      stageKey: stageKey === undefined ? retired.stageKey : stageKey,
      roleKey: roleKey === undefined ? retired.roleKey : roleKey,
      checkQuestion: checkQuestion === undefined ? retired.checkQuestion : checkQuestion,
      timesSaid: timesSaid ?? retired.timesSaid,
      quotes: quotes ?? retired.quotes,
      supersedesRuleKey: retired.supersedesRuleKey,
      replacesRuleId: old.id,
      createdByKind: actor.kind,
      createdById: actor.id,
    });
    return toRule(tx, companyId, row);
  }

  async function changeWithin(tx: Executor, companyId: string, id: string, change: RuleChange, actor: Actor): Promise<Rule> {
    return replaceWithin(tx, companyId, id, actor, (old) => {
      const text = change.text ?? old.text;
      const act = change.act === undefined ? old.act : change.act;
      const setting = change.setting === undefined ? old.setting : change.setting;
      const effect = change.effect ?? old.effect;
      const tool = change.tool === undefined ? old.tool : change.tool;
      const stageKey = change.stageKey === undefined ? old.stageKey : change.stageKey;
      const roleKey = change.roleKey === undefined ? old.roleKey : change.roleKey;
      const checkQuestion = change.checkQuestion === undefined ? old.checkQuestion : change.checkQuestion;
      const sameScope = stageKey === old.stageKey && roleKey === old.roleKey && checkQuestion === old.checkQuestion;
      // A change that changes nothing would write a row, and on a proposal it would accept it without a word.
      if (text === old.text && act === old.act && sameSetting(setting, old.setting) && effect === old.effect && sameTool(tool, old.tool) && sameScope) {
        throw new ValidationError("Change at least one part of the rule.", { ruleId: id });
      }
      // The schema checks a new rule. A change sends only some fields, so the service checks the merged row.
      if (!effectFits({ effect, act, tool, setting })) throw new ValidationError(EFFECT_MESSAGE, { field: "effect" });
      // Task A5: the tool's permission says whether a call of it asks. A rule the person writes never allows a tool.
      if (effect === "allow" && tool) throw new ValidationError(RULE_CANNOT_ALLOW_A_TOOL, { field: "effect" });
      if (!settingFits({ act, setting })) throw new ValidationError(PREVIEW_HAS_NO_TIME_LIMIT, { field: "setting" });
      // The person wrote this sentence now, so the rule is theirs. The history keeps where it came from.
      return { text, reason: reasonOf(change.reason), act, setting, effect, tool, source: "person", status: "active", stageKey, roleKey, checkQuestion };
    });
  }

  /**
   * A person restores a removed person rule or a removed guardrail: a new active row under the same key, on the
   * caller's transaction. When the chain replaced an older rule that is active now, the older rule is dropped again.
   * Answers the restored row and the key of the older rule it dropped.
   *
   * Task C2: Ask me first on an act of the "Hindsight OS" group of the Tools page restores the team's guardrail.
   * Only a guardrail of that group comes back. A guardrail of a retired act, such as `new_kind_of_act` or
   * `delete_outside`, keeps the 409. A restore adds a hold, so no waiting request goes ahead. A second restore of a
   * guardrail that is active again answers the active row, so two tabs write one rule.
   */
  async function restoreWithin(tx: Executor, companyId: string, id: string, actor: Actor): Promise<{ rule: Rule; droppedKey: string | null }> {
    const current = (await historyWithin(tx, companyId, id)).at(-1)!;
    const groupGuardrail = current.source === "guardrail" && current.act !== null && HINDSIGHT_OS_ACTS.has(current.act);
    if (groupGuardrail && current.status === "active") return { rule: current, droppedKey: null };
    if ((current.source !== "person" && !groupGuardrail) || current.status !== "dropped") throw new ConflictError("Only a removed rule from the person or a removed guardrail of Hindsight OS can be restored.", { ruleId: id, status: current.status, source: current.source });
    if (current.effect === "allow" && current.tool) throw new ValidationError(RULE_CANNOT_ALLOW_A_TOOL, { ruleId: id });
    const rule = await replaceWithin(tx, companyId, current.id, actor, (old) => ({ text: old.text, reason: null, act: old.act, setting: old.setting, effect: old.effect, tool: old.tool, source: old.source, status: "active" }), "reset", { fromDropped: true });
    if (!rule.supersedesRuleKey) return { rule, droppedKey: null };
    const older = (await historyWithin(tx, companyId, rule.supersedesRuleKey).catch(() => [])).at(-1);
    if (older?.source !== "person" || older.status !== "active") return { rule, droppedKey: null };
    await dropWithin(tx, companyId, older.id, actor, REPLACED_BY_NOTE);
    return { rule, droppedKey: rule.supersedesRuleKey };
  }

  async function dropWithin(tx: Executor, companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
    return replaceWithin(tx, companyId, id, actor, (old) => ({ text: old.text, reason: reasonOf(reason), act: old.act, setting: old.setting, effect: old.effect, tool: old.tool, source: old.source, status: "dropped" }), "reset");
  }

  async function acceptWithin(tx: Executor, companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
    const old = ruleOr404(await repo.findRule(tx, companyId, id), id);
    if (old.status !== "proposed" || old.retiredAt) throw new ConflictError("This rule is not a proposal, so there is nothing to accept.", { ruleId: id, status: old.status });
    if (old.effect === "allow" && old.tool) {
      await allowProposedTool(tx, companyId, old, actor);
      return replaceWithin(tx, companyId, id, actor, (row) => ({ text: row.text, reason: TOOL_SET_TO_ALLOW, act: row.act, setting: row.setting, effect: row.effect, tool: row.tool, source: row.source, status: "dropped" }), "reset");
    }
    return replaceWithin(tx, companyId, id, actor, (row) => ({ text: row.text, reason: reasonOf(reason), act: row.act, setting: row.setting, effect: row.effect, tool: row.tool, source: row.source, status: "active" }));
  }

  /**
   * Task A5: the person's yes to an agent's allow proposal sets the tool to Allow, for the proposal's function, or for
   * every team on a proposal for every team. A proposal with no connection names every connection of its
   * application. A proposal with no tool name names every tool of the connection. Each row gets one audit row.
   */
  async function allowProposedTool(tx: Executor, companyId: string, rule: repo.RuleRow, actor: Actor): Promise<void> {
    const tool = rule.tool!;
    const connectionIds = tool.connectionId
      ? (await tx.select({ id: toolConnections.id }).from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, tool.connectionId)))).map((row) => row.id)
      : (
          await tx
            .select({ id: toolConnections.id })
            .from(toolConnections)
            .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
            .where(and(eq(toolConnections.companyId, companyId), eq(toolApplications.key, tool.applicationKey)))
        ).map((row) => row.id);
    if (connectionIds.length === 0) throw new ConflictError(NO_CONNECTION_TO_ALLOW, { ruleId: rule.id, applicationKey: tool.applicationKey });
    const toolName = tool.toolName === null ? "*" : tool.applicationKey === "composio" ? tool.toolName.toUpperCase() : tool.toolName;
    const setById = actor.kind === "system" ? null : actor.id;
    for (const connectionId of connectionIds) {
      await setPermission(tx, { companyId, businessFunctionId: rule.businessFunctionId, connectionId, toolName, permission: "allow", setBy: { kind: "person", id: setById } });
      await insertAuditEvent(tx, { id: newId(), companyId, type: "permission_set", outcome: "success", actorKind: actor.kind, actorId: setById, connectionId, toolName, details: { permission: "allow", businessFunctionId: rule.businessFunctionId, toolName, ruleId: rule.id } });
    }
    log.info("a person set a tool to Allow from an agent's proposal", { companyId, ruleId: rule.id, connections: connectionIds.length, toolName });
  }

  /** Every row of one rule, oldest first. Any row of the chain names the whole chain. */
  async function historyWithin(tx: Executor, companyId: string, id: string): Promise<Rule[]> {
    let first = ruleOr404(await repo.findRule(tx, companyId, id), id);
    while (first.replacesRuleId) {
      const earlier = await repo.findRule(tx, companyId, first.replacesRuleId);
      if (!earlier) break;
      first = earlier;
    }
    const chain = [first];
    for (let next = await repo.findReplacement(tx, companyId, first.id); next; next = await repo.findReplacement(tx, companyId, next.id)) chain.push(next);
    return withOffers(tx, companyId, chain);
  }

  /**
   * A rule changed or went. Each open request that a row of this rule held is read again, on the caller's transaction.
   *
   * Another rule that holds the act now takes the request over, and the request quotes it. A request that no rule
   * holds now is returned to approve. A request that cannot happen now, such as a call a tool setting blocks, is
   * returned to refuse with its reason. The caller decides both after the commit. A tool call that a tool setting still asks about keeps waiting, with no rule. A
   * request whose yes is being carried out keeps its act and its rule, so the yes counts on the rule.
   */
  async function releaseHeldWithin(tx: Executor, companyId: string, ruleId: string): Promise<Release> {
    if (!deps.holdNow?.current) return { approve: [], refuse: [] };
    const chain = await historyWithin(tx, companyId, ruleId);
    return releaseRowsWithin(tx, companyId, await lockRequestsHeldBy(tx, companyId, chain.map((row) => row.id)), false);
  }

  /**
   * Task A5: the person set a tool of this connection to Allow. Each held call on the connection is read again
   * through `holdNowWithin`, on the caller's transaction. A call that a permission still asks about keeps waiting as
   * it is. The caller lets go the rest with `releaseCallsOfToolAfter`, after the commit.
   */
  async function releaseCallsOfToolWithin(tx: Executor, companyId: string, connectionId: string): Promise<Release> {
    if (!deps.holdNow?.current) return { approve: [], refuse: [] };
    return releaseRowsWithin(tx, companyId, await lockToolCallRequests(tx, companyId, connectionId), true);
  }

  /**
   * The start of the server reads each held call on the connection again, with every check of `holdNowWithin`. A
   * call goes ahead when the tool's setting allows it now, from a row or from the default. A person who connects a
   * tool wants it to run. A call that a setting, a rule or a policy still holds keeps waiting. The caller lets go the
   * rest with `releaseCallsOfToolAfterStart`, after the commit.
   */
  async function releaseCallsAtStartWithin(tx: Executor, companyId: string, connectionId: string): Promise<Release> {
    if (!deps.holdNow?.current) return { approve: [], refuse: [] };
    return releaseRowsWithin(tx, companyId, await lockToolCallRequests(tx, companyId, connectionId), true);
  }

  /** Reads each locked request again. With `keepAsking`, a request that a tool setting still asks about stays as it is. */
  async function releaseRowsWithin(tx: Executor, companyId: string, rows: Awaited<ReturnType<typeof lockRequestsHeldBy>>, keepAsking: boolean): Promise<Release> {
    const out: Release = { approve: [], refuse: [] };
    const check = deps.holdNow?.current;
    if (!check) return out;
    for (const row of rows) {
      const payload = row.payload as unknown as ApprovePayload;
      const now = await check(tx, companyId, row);
      if (now.kind === "unknown") continue;
      const { ruleId: _ruleId, ...unheld } = payload;
      let next: ApprovePayload;
      if (now.kind === "none" || now.kind === "blocked") {
        // A yes is being carried out. The request keeps the rule, so the yes counts on it when the rule still holds an act.
        if (actingNow(row.payload)) next = { ...payload, detail: RULE_GONE_WHILE_ACTING };
        else {
          if (row.status === "pending") {
            if (now.kind === "none") out.approve.push(row.id);
            else out.refuse.push({ id: row.id, reason: now.reason ?? TOOL_SETTING_BLOCKS });
          }
          continue;
        }
      } else if (now.kind === "tool_setting") {
        if (keepAsking) continue;
        // A tool setting holds the call now, so no allow rule can pass it and the card offers no allow.
        const { allowTool: _allowTool, ...call } = payload.call ?? { allowTool: undefined };
        next = { ...unheld, detail: TOOL_SETTING_HOLDS, ...(payload.call ? { call: { ...(call as NonNullable<ApprovePayload["call"]>), ruleAct: null, canAllow: false, allowRuleCount: 0, allowToolCount: 0, canAllowConnection: false, allowConnectionRuleCount: 0 } } : {}) };
      } else {
        // A request with no place took one in this read. It keeps that place, so the next read gives the same answer.
        const placed = typeof now.samplePlace === "number" && typeof payload.samplePlace !== "number" ? { samplePlace: now.samplePlace } : {};
        if (now.rule.id === payload.ruleId && !("samplePlace" in placed)) continue;
        const act = now.rule.act === "delete_outside" || now.rule.act === "new_kind_of_act" ? now.rule.act : null;
        // A hire rule holds an install when no creation rule does. The card reads which kind of rule holds it now.
        const ruleAct = payload.effect?.kind === "create_function" ? { ruleAct: now.rule.act === "hire_agent" ? ("hire_agent" as const) : undefined } : {};
        next = { ...payload, ...placed, ...ruleAct, ruleId: now.rule.id, ...(payload.detail !== undefined ? { detail: quoteRule(payload.detail, now.rule.text) } : {}), ...(payload.call && act ? { call: { ...payload.call, ruleAct: act } } : {}) };
      }
      await updateInteraction(tx, row.id, { payload: next as unknown as Record<string, unknown> });
    }
    return out;
  }

  /**
   * A release did not happen. The request still waits for a person, so it names no rule now, and its detail says why
   * it waits. A request a person decided in the meantime, or whose yes is being carried out, is left as it is.
   */
  async function markReleaseFailed(companyId: string, id: string, gone: string, reason: string): Promise<void> {
    await db.transaction(async (tx) => {
      const row = await lockInteraction(tx, companyId, id);
      if (!row || row.status !== "pending" || actingNow(row.payload)) return;
      const { ruleId: _ruleId, ...payload } = row.payload as unknown as ApprovePayload;
      const detail = `${gone}, but ${actOf(payload as ApprovePayload)} did not happen: ${reason.trim()} Approve or decline it.`;
      await updateInteraction(tx, id, { payload: { ...payload, detail } as unknown as Record<string, unknown> }, "pending");
    });
  }

  /** After the commit: the system approves each request that no rule holds now, and refuses each request that cannot happen now. */
  async function releaseAfter(companyId: string, ruleId: string | null, release: Release, note: string): Promise<void> {
    const gone = note === RULE_REMOVED ? "The rule was removed" : note === TOOL_ALLOWED ? "The person set this tool to Allow" : note === SETTING_ALLOWS ? "The tool's setting allows this call now" : "The rule changed";
    const decisions = [...release.approve.map((id) => ({ id, next: "approved" as const, note })), ...release.refuse.map(({ id, reason }) => ({ id, next: "rejected" as const, note: reason }))];
    for (const decision of decisions) {
      try {
        await deps.requests?.releaseByRule(companyId, decision.id, decision.note, decision.next);
        log.info("a rule change released a request", { companyId, ruleId, interactionId: decision.id, next: decision.next });
      } catch (err) {
        const reason = err instanceof Error && err.message ? err.message : "The server did not say why.";
        log.warn("a rule change did not release a request", { companyId, ruleId, interactionId: decision.id, error: reason });
        await markReleaseFailed(companyId, decision.id, gone, /[.!?]$/.test(reason.trim()) ? reason : `${reason}.`).catch((markErr: unknown) => log.warn("a failed release was not written on its request", { companyId, interactionId: decision.id, error: markErr instanceof Error ? markErr.message : String(markErr) }));
      }
    }
  }

  /**
   * The ids of the pending requests that a stop of this rule lets go ahead. Each request is read again with the check a
   * release runs, with the rows of this rule left out. A request that another rule holds, or that a tool setting still
   * asks about, stays out. The read takes no lock and writes nothing. Null when the server has no check.
   */
  async function goesAheadAfterStop(companyId: string, chainIds: readonly string[], held: Array<{ id: string }>): Promise<Set<string> | null> {
    const check = deps.holdNow?.current;
    if (!check) return null;
    const read = { ignoreRuleIds: new Set(chainIds), readOnly: true };
    const ahead = new Set<string>();
    for (const request of held) {
      const row = await findInteraction(db, companyId, request.id);
      if (row?.status === "pending" && !actingNow(row.payload) && (await check(db, companyId, row, read)).kind === "none") ahead.add(row.id);
    }
    return ahead;
  }

  /**
   * After the commit: a person rule that changed or came back is retained again, and its directive is synced. When
   * `resweep` is true, the sweep checks the skills and the plan again in the background.
   */
  async function afterPersonEdit(companyId: string, rule: Rule, actor: Actor, resweep = false): Promise<void> {
    const hooks = deps.personRules?.current;
    if (!hooks || rule.source !== "person") return;
    try {
      const key = await hooks.ruleKeyOf(companyId, rule.id);
      if (!key) return;
      if (actor.kind === "user") await hooks.retainCurrent(companyId, key, actor.id);
      await hooks.syncDirective(companyId, key);
      if (resweep) await hooks.resweepRule(companyId, key);
    } catch (err) {
      log.warn("a person rule did not reach Hindsight after a change", { companyId, ruleId: rule.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** After the commit of a restore: the skill amendments of the rule come back where their quote is still in the skill. */
  async function afterPersonRestore(companyId: string, rule: Rule): Promise<void> {
    const hooks = deps.personRules?.current;
    if (!hooks || rule.source !== "person") return;
    const key = await hooks.ruleKeyOf(companyId, rule.id).catch(() => null);
    if (key) await hooks.restoreSkillAmendments(companyId, key);
  }

  /** A person restores a removed person rule. It is retained again, and its directive is synced. */
  async function restore(companyId: string, id: string, actor: Actor): Promise<Rule> {
    const { rule, droppedKey } = await db.transaction(async (tx) => {
      if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
      return restoreWithin(tx, companyId, id, actor);
    });
    log.info("a person restored a rule", { companyId, ruleId: rule.id, droppedKey });
    await afterPersonEdit(companyId, rule, actor);
    await afterPersonRestore(companyId, rule);
    // The older rule that the restored rule replaced goes again, and so does its directive.
    if (droppedKey) await deps.personRules?.current?.syncDirective(companyId, droppedKey);
    return liveRule(db, companyId, rule);
  }

  /**
   * After the commit of a drop: the directive goes, every retained version goes, and the skill amendments of the rule
   * are marked removed. When the chain replaced an older rule, the older rule comes back, as a restore does.
   */
  async function afterPersonDrop(companyId: string, rule: Rule, actor: Actor): Promise<void> {
    const hooks = deps.personRules?.current;
    if (!hooks || rule.source !== "person") return;
    const key = await hooks.ruleKeyOf(companyId, rule.id).catch(() => null);
    if (!key) return;
    // The version of the dropped row. A restore after the drop retains a later version, and the forget keeps it.
    const version = (await historyWithin(db, companyId, rule.id).catch(() => [])).findIndex((row) => row.id === rule.id) + 1;
    await hooks.syncDirective(companyId, key);
    if (version > 0) await hooks.forgetRule(companyId, key, version);
    await hooks.removeSkillAmendments(companyId, key);
    if (!rule.supersedesRuleKey) return;
    try {
      const older = (await historyWithin(db, companyId, rule.supersedesRuleKey)).at(-1);
      if (older?.source === "person" && older.status === "dropped") await restore(companyId, older.id, actor);
    } catch (err) {
      log.warn("the older rule did not come back after a remove", { companyId, ruleKey: key, olderKey: rule.supersedesRuleKey, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** True when the change can let go of what the rule held: a new effect, a new act or a new setting. */
  const loosens = (old: repo.RuleRow, next: Rule): boolean => next.effect !== old.effect || next.act !== old.act || !sameSetting(next.setting, old.setting);

  return {
    createWithin,
    replaceWithin,
    changeWithin,
    dropWithin,
    releaseHeldWithin,
    releaseCallsOfToolWithin,
    /** Lets go the requests of `releaseCallsOfToolWithin`, after the commit. */
    releaseCallsOfToolAfter: (companyId: string, ruleId: string | null, release: Release) => releaseAfter(companyId, ruleId, release, TOOL_ALLOWED),
    releaseCallsAtStartWithin,
    /** Lets go the requests of `releaseCallsAtStartWithin`, after the commit. No rule changed, so the note names the setting. */
    releaseCallsOfToolAfterStart: (companyId: string, release: Release) => releaseAfter(companyId, null, release, SETTING_ALLOWS),
    acceptWithin,
    historyWithin,

    /** Task A5: true when accepting this rule sets a tool to Allow. That is a proposal of an allow rule with a tool. */
    async acceptSetsPermission(companyId: string, id: string): Promise<boolean> {
      const row = await repo.findRule(db, companyId, id);
      return row !== null && row.status === "proposed" && row.effect === "allow" && row.tool !== null;
    },
    restoreWithin,
    restore,

    /** The current rules that are active or proposed. With a function, its rules and the rules for every team. */
    async list(companyId: string, businessFunctionId?: string): Promise<Rule[]> {
      return withLiveOffers(db, companyId, await withOffers(db, companyId, await repo.listCurrentRules(db, companyId, businessFunctionId)));
    },

    /**
     * What a stop of this rule lets go ahead now: where the rule applies, and the pending requests its rows hold. With
     * a request, the count splits into the requests of that request's function and the requests of other functions.
     * With a function and no request, it splits by that function.
     */
    async holding(companyId: string, id: string, context: { requestId?: string | undefined; businessFunctionId?: string | undefined }): Promise<RuleHolding> {
      const row = ruleOr404(await repo.findRule(db, companyId, id), id);
      const chain = await historyWithin(db, companyId, id);
      const pending = await listPendingHeldBy(db, companyId, chain.map((link) => link.id));
      // Part E: the count is exact. A request that another rule holds still waits after the stop, so it is left out.
      const ahead = await goesAheadAfterStop(companyId, chain.map((link) => link.id), pending);
      const held = ahead ? pending.filter((request) => ahead.has(request.id)) : pending;
      const fn = row.businessFunctionId ? await findFunction(db, companyId, row.businessFunctionId) : null;
      const team = fn?.teamId ? await findTeam(db, companyId, fn.teamId) : null;
      const hereFunction = context.requestId ? await functionOfRequest(db, companyId, context.requestId) : context.businessFunctionId;
      const here = hereFunction === undefined ? null : held.filter((request) => request.functionId === hereFunction).length;
      return {
        ruleId: row.id,
        scope: row.businessFunctionId ? "function" : "organization",
        functionName: fn?.name ?? null,
        teamName: team?.name ?? null,
        total: held.length,
        here,
        elsewhere: here === null ? null : held.length - here,
        cannotUndo: actsThatCannotBeUndone(held.map((request) => request.payload)),
      };
    },

    async history(companyId: string, id: string): Promise<Rule[]> {
      return withLiveOffers(db, companyId, await historyWithin(db, companyId, id));
    },

    /** A person writes a rule. It is active at once. */
    async create(companyId: string, body: RuleCreateInput, actor: Actor): Promise<Rule> {
      // Task A5: the tool's permission says whether a call of it asks. A rule the person writes never allows a tool.
      if (body.effect === "allow" && body.tool) throw new ValidationError(RULE_CANNOT_ALLOW_A_TOOL, { field: "effect" });
      const made = await db.transaction(async (tx) => {
        // The company lock makes two proposals at once count one after the other.
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        // An agent that reads outside text could be steered into filling Waiting with proposals. So each agent has a limit.
        if (actor.kind === "agent" && (await repo.countOpenProposals(tx, companyId, actor.id)) >= MAX_OPEN_PROPOSALS) {
          throw new ConflictError(TOO_MANY_PROPOSALS, { agentId: actor.id, limit: MAX_OPEN_PROPOSALS });
        }
        const businessFunctionId = await functionOr404(tx, companyId, body.businessFunctionId);
        // Task C2: the Tools page writes a team's guardrail of Hindsight OS again with its own sentence. It stays a
        // guardrail. Under the company lock, a second write while the guardrail is active answers that row.
        const guardrail = businessFunctionId ? groupGuardrailOf(body) : undefined;
        if (guardrail && businessFunctionId) {
          const [active] = (await repo.listHoldingRules(tx, companyId, businessFunctionId, guardrail.act)).filter((row) => row.businessFunctionId === businessFunctionId && row.source === "guardrail");
          if (active) return toRule(tx, companyId, active);
        }
        const rule = await createWithin(tx, companyId, { businessFunctionId, text: body.text, reason: reasonOf(body.reason), act: body.act ?? null, setting: body.setting ?? null, effect: body.effect ?? "hold", tool: body.tool ?? null, source: guardrail ? "guardrail" : "person", status: "active" }, actor);
        log.info("a person wrote a rule", { companyId, ruleId: rule.id, businessFunctionId });
        return rule;
      });
      return liveRule(db, companyId, made);
    },

    /** An agent proposes a rule. It waits for a person to accept it or drop it. */
    async propose(companyId: string, body: RuleCreateInput, actor: Actor): Promise<Rule> {
      const reason = reasonOf(body.reason);
      if (!reason) throw new ValidationError("Say why you propose this rule.", { field: "reason" });
      // An agent once proposed a permission with a destructive act, and the rule held every call it meant to allow.
      if (body.effect === "hold" && body.act && readsAsPermission(body.text)) throw new ValidationError(PERMISSION_AS_HOLD, { field: "effect" });
      const proposed = await db.transaction(async (tx) => {
        // The company lock makes two proposals at once count one after the other.
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        // An agent that reads outside text could be steered into filling Waiting with proposals. So each agent has a limit.
        if (actor.kind === "agent" && (await repo.countOpenProposals(tx, companyId, actor.id)) >= MAX_OPEN_PROPOSALS) {
          throw new ConflictError(TOO_MANY_PROPOSALS, { agentId: actor.id, limit: MAX_OPEN_PROPOSALS });
        }
        const businessFunctionId = await functionOr404(tx, companyId, body.businessFunctionId);
        const rule = await createWithin(tx, companyId, { businessFunctionId, text: body.text, reason, act: body.act ?? null, setting: body.setting ?? null, effect: body.effect ?? "hold", tool: body.tool ?? null, source: "proposed", status: "proposed" }, actor);
        log.info("an agent proposed a rule", { companyId, ruleId: rule.id, agentId: actor.id, businessFunctionId });
        return rule;
      });
      return liveRule(db, companyId, proposed);
    },

    /** A person changes a rule. A change of effect, act or setting releases each request that no rule holds now. */
    async change(companyId: string, id: string, change: RuleChange, actor: Actor): Promise<Rule> {
      const { rule, release, resweep } = await db.transaction(async (tx) => {
        // The company lock makes two rule changes at once run one after the other, so each reads the other's rows.
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const old = await repo.findRule(tx, companyId, id);
        const rule = await changeWithin(tx, companyId, id, change, actor);
        // Plan Part D, Task D2: a new text or a new role can change which skill lines conflict with the rule.
        const resweep = !old || old.source !== "person" || old.text !== rule.text || old.roleKey !== rule.roleKey;
        return { rule, resweep, release: old && loosens(old, rule) ? await releaseHeldWithin(tx, companyId, rule.id) : { approve: [], refuse: [] } };
      });
      await releaseAfter(companyId, rule.id, release, RULE_CHANGED);
      await afterPersonEdit(companyId, rule, actor, resweep);
      return liveRule(db, companyId, rule);
    },

    /** A person drops a rule. Each request that no rule holds now is released. */
    async drop(companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
      const { rule, release } = await db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const rule = await dropWithin(tx, companyId, id, actor, reason);
        return { rule, release: await releaseHeldWithin(tx, companyId, rule.id) };
      });
      await releaseAfter(companyId, rule.id, release, RULE_REMOVED);
      await afterPersonDrop(companyId, rule, actor);
      return liveRule(db, companyId, rule);
    },

    async accept(companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
      return liveRule(db, companyId, await db.transaction((tx) => acceptWithin(tx, companyId, id, actor, reason)));
    },

    /**
     * Part 1, Task 9: "Stop asking me for this". A person retires a rule that holds an act, from the card it holds.
     *
     * It drops the rule, as a drop does. A request that no rule holds now is released. It returns the dropped row, so
     * the card can undo with a new rule of the same text, act and setting.
     */
    async stopHolding(companyId: string, id: string, actor: Actor): Promise<Rule> {
      const { dropped, release } = await db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const row = ruleOr404(await repo.findRule(tx, companyId, id), id);
        if (row.retiredAt) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId: id });
        // Every act the server holds can stop asking from its card. A rule the server cannot see holds nothing.
        if (row.effect !== "hold" || row.act === null || !SERVER_HELD_ACTS.includes(row.act) || row.status !== "active") throw new ConflictError("This rule holds nothing that waits for you, so there is nothing to stop.", { ruleId: id, act: row.act, status: row.status });
        const dropped = await dropWithin(tx, companyId, id, actor, "The person asked the team to stop asking.");
        log.info("a person stopped a hold", { companyId, ruleId: id, businessFunctionId: row.businessFunctionId });
        return { dropped, release: await releaseHeldWithin(tx, companyId, dropped.id) };
      });
      await releaseAfter(companyId, dropped.id, release, RULE_REMOVED);
      return liveRule(db, companyId, dropped);
    },
  };
}

export type RuleService = ReturnType<typeof createRuleService>;
