import { newId, type Database, type Executor } from "@hindsight-os/db";
import { EFFECT_MESSAGE, PREVIEW_HAS_NO_TIME_LIMIT, effectFits, readsAsPermission, settingFits, type ActKind, type Actor, type ApprovePayload, type Rule, type RuleChange, type RuleCreateInput, type RuleEffect, type RuleSetting, type RuleSource, type RuleStatus, type RuleTool } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";
import { lockCompany } from "../repos/companies";
import { actingNow, lockRequestsHeldBy, updateInteraction } from "../repos/interactions";
import * as repo from "../repos/rules";
import type { InteractionService } from "./interactions";
import type { HoldNowCheck } from "./rule-release";
import { withOffer } from "./rule-holds";

export interface RuleServiceDeps {
  db: Database;
  log: Logger;
  /** A request that no rule holds after a change is approved through the same path as a person's yes. */
  requests?: Pick<InteractionService, "releaseByRule"> | undefined;
  /** Reads the hold of a waiting request again. The checks act through services built after this one, so `app.ts` fills it in. */
  holdNow?: { current: HoldNowCheck | null } | undefined;
}

/** The note on a request that a drop released. The task's timeline and the request say it. */
export const RULE_REMOVED = "The rule was removed, so the request was approved.";
/** The note on a request that a change of the rule released. */
export const RULE_CHANGED = "The rule changed and no longer holds this act, so the request was approved.";
/** The words on a held tool call that a tool setting still holds after the rule let it go. */
export const TOOL_SETTING_HOLDS = "A tool setting asks a person before this call runs.";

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

/** The 400 an agent gets when its sentence lets the team act without asking, but the proposal holds the act. */
export const PERMISSION_AS_HOLD =
  "This rule lets the team act without asking, but it holds the act. Propose it with effect allow and name the tool. Use effect hold only for a limit.";

/** The row as the API shape, with the offer to hold a sample worked out. */
const toRule = (row: repo.RuleRow): Rule => withOffer(repo.toRule(row));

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
      createdByKind: actor.kind,
      createdById: actor.id,
    });
    return toRule(row);
  }

  /**
   * Replace the current row of a rule with a new row, on the caller's transaction.
   *
   * A row that a later row replaced is refused with 409, and so is a dropped rule. The trust count moves to the
   * new row when the act and the effect stay the same. A new act or a new effect starts its count at zero, and so
   * does a drop.
   */
  async function replaceWithin(
    tx: Executor,
    companyId: string,
    id: string,
    actor: Actor,
    next: (old: repo.RuleRow) => Required<Pick<NewRule, "effect" | "tool">> & Pick<NewRule, "text" | "reason" | "act" | "setting" | "source" | "status">,
    trust: "carry" | "reset" = "carry",
  ): Promise<Rule> {
    const old = ruleOr404(await repo.findRule(tx, companyId, id), id);
    if (old.retiredAt) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId: id });
    if (old.status === "dropped") throw new ConflictError("This rule was dropped. Write a new rule.", { ruleId: id });
    const values = next(old);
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
      replacesRuleId: old.id,
      createdByKind: actor.kind,
      createdById: actor.id,
    });
    return toRule(row);
  }

  async function changeWithin(tx: Executor, companyId: string, id: string, change: RuleChange, actor: Actor): Promise<Rule> {
    return replaceWithin(tx, companyId, id, actor, (old) => {
      const text = change.text ?? old.text;
      const act = change.act === undefined ? old.act : change.act;
      const setting = change.setting === undefined ? old.setting : change.setting;
      const effect = change.effect ?? old.effect;
      const tool = change.tool === undefined ? old.tool : change.tool;
      // A change that changes nothing would write a row, and on a proposal it would accept it without a word.
      if (text === old.text && act === old.act && sameSetting(setting, old.setting) && effect === old.effect && sameTool(tool, old.tool)) {
        throw new ValidationError("Change at least one part of the rule.", { ruleId: id });
      }
      // The schema checks a new rule. A change sends only some fields, so the service checks the merged row.
      if (!effectFits({ effect, act, tool, setting })) throw new ValidationError(EFFECT_MESSAGE, { field: "effect" });
      if (!settingFits({ act, setting })) throw new ValidationError(PREVIEW_HAS_NO_TIME_LIMIT, { field: "setting" });
      // The person wrote this sentence now, so the rule is theirs. The history keeps where it came from.
      return { text, reason: reasonOf(change.reason), act, setting, effect, tool, source: "person", status: "active" };
    });
  }

  async function dropWithin(tx: Executor, companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
    return replaceWithin(tx, companyId, id, actor, (old) => ({ text: old.text, reason: reasonOf(reason), act: old.act, setting: old.setting, effect: old.effect, tool: old.tool, source: old.source, status: "dropped" }), "reset");
  }

  async function acceptWithin(tx: Executor, companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
    const old = ruleOr404(await repo.findRule(tx, companyId, id), id);
    if (old.status !== "proposed" || old.retiredAt) throw new ConflictError("This rule is not a proposal, so there is nothing to accept.", { ruleId: id, status: old.status });
    return replaceWithin(tx, companyId, id, actor, (row) => ({ text: row.text, reason: reasonOf(reason), act: row.act, setting: row.setting, effect: row.effect, tool: row.tool, source: row.source, status: "active" }));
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
    return chain.map(toRule);
  }

  /**
   * A rule changed or went. Each open request that a row of this rule held is read again, on the caller's transaction.
   *
   * Another rule that holds the act now takes the request over, and the request quotes it. A request that no rule
   * holds now is returned, and the caller approves it after the commit. A tool call that a tool setting still asks
   * about keeps waiting, with no rule. A request whose yes is being carried out is left as it is.
   */
  async function releaseHeldWithin(tx: Executor, companyId: string, ruleId: string): Promise<string[]> {
    const check = deps.holdNow?.current;
    if (!check) return [];
    const chain = await historyWithin(tx, companyId, ruleId);
    const textOf = new Map(chain.map((row) => [row.id, row.text]));
    const release: string[] = [];
    for (const row of await lockRequestsHeldBy(tx, companyId, chain.map((row) => row.id))) {
      if (actingNow(row.payload)) continue;
      const payload = row.payload as unknown as ApprovePayload;
      const now = await check(tx, companyId, row);
      if (now.kind === "unknown") continue;
      if (now.kind === "none") {
        if (row.status === "pending") release.push(row.id);
        continue;
      }
      const said = payload.ruleId ? textOf.get(payload.ruleId) : undefined;
      const quote = (text: string) => (said !== undefined && payload.detail ? payload.detail.replace(`The rule says: ${said}`, text) : payload.detail);
      let next: ApprovePayload;
      if (now.kind === "tool_setting") {
        const { ruleId: _ruleId, ...rest } = payload;
        next = { ...rest, detail: quote(TOOL_SETTING_HOLDS) ?? TOOL_SETTING_HOLDS, ...(payload.call ? { call: { ...payload.call, ruleAct: null } } : {}) };
      } else {
        if (now.rule.id === payload.ruleId) continue;
        const act = now.rule.act === "delete_outside" || now.rule.act === "new_kind_of_act" ? now.rule.act : null;
        next = { ...payload, ruleId: now.rule.id, ...(payload.detail !== undefined ? { detail: quote(`The rule says: ${now.rule.text}`) } : {}), ...(payload.call && act ? { call: { ...payload.call, ruleAct: act } } : {}) };
      }
      await updateInteraction(tx, row.id, { payload: next as unknown as Record<string, unknown> });
    }
    return release;
  }

  /** After the commit: each request that no rule holds now is approved by the system. A failure is logged, and the request waits. */
  async function releaseAfter(companyId: string, ruleId: string, ids: string[], note: string): Promise<void> {
    for (const id of ids) {
      try {
        await deps.requests?.releaseByRule(companyId, id, note);
        log.info("a rule change released a request", { companyId, ruleId, interactionId: id });
      } catch (err) {
        log.warn("a rule change did not release a request", { companyId, ruleId, interactionId: id, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  /** True when the change can let go of what the rule held: a new effect, a new act or a new setting. */
  const loosens = (old: repo.RuleRow, next: Rule): boolean => next.effect !== old.effect || next.act !== old.act || !sameSetting(next.setting, old.setting);

  return {
    createWithin,
    changeWithin,
    dropWithin,
    releaseHeldWithin,
    acceptWithin,
    historyWithin,

    /** The current rules that are active or proposed. With a function, its rules and the rules for every team. */
    async list(companyId: string, businessFunctionId?: string): Promise<Rule[]> {
      return (await repo.listCurrentRules(db, companyId, businessFunctionId)).map(toRule);
    },

    history(companyId: string, id: string): Promise<Rule[]> {
      return historyWithin(db, companyId, id);
    },

    /** A person writes a rule. It is active at once. */
    create(companyId: string, body: RuleCreateInput, actor: Actor): Promise<Rule> {
      return db.transaction(async (tx) => {
        // The company lock makes two proposals at once count one after the other.
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        // An agent that reads outside text could be steered into filling Waiting with proposals. So each agent has a limit.
        if (actor.kind === "agent" && (await repo.countOpenProposals(tx, companyId, actor.id)) >= MAX_OPEN_PROPOSALS) {
          throw new ConflictError(TOO_MANY_PROPOSALS, { agentId: actor.id, limit: MAX_OPEN_PROPOSALS });
        }
        const businessFunctionId = await functionOr404(tx, companyId, body.businessFunctionId);
        const rule = await createWithin(tx, companyId, { businessFunctionId, text: body.text, reason: reasonOf(body.reason), act: body.act ?? null, setting: body.setting ?? null, effect: body.effect ?? "hold", tool: body.tool ?? null, source: "person", status: "active" }, actor);
        log.info("a person wrote a rule", { companyId, ruleId: rule.id, businessFunctionId });
        return rule;
      });
    },

    /** An agent proposes a rule. It waits for a person to accept it or drop it. */
    propose(companyId: string, body: RuleCreateInput, actor: Actor): Promise<Rule> {
      const reason = reasonOf(body.reason);
      if (!reason) throw new ValidationError("Say why you propose this rule.", { field: "reason" });
      // An agent once proposed a permission with a destructive act, and the rule held every call it meant to allow.
      if (body.effect === "hold" && body.act && readsAsPermission(body.text)) throw new ValidationError(PERMISSION_AS_HOLD, { field: "effect" });
      return db.transaction(async (tx) => {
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
    },

    /** A person changes a rule. A change of effect, act or setting releases each request that no rule holds now. */
    async change(companyId: string, id: string, change: RuleChange, actor: Actor): Promise<Rule> {
      const { rule, release } = await db.transaction(async (tx) => {
        const old = await repo.findRule(tx, companyId, id);
        const rule = await changeWithin(tx, companyId, id, change, actor);
        return { rule, release: old && loosens(old, rule) ? await releaseHeldWithin(tx, companyId, rule.id) : [] };
      });
      await releaseAfter(companyId, rule.id, release, RULE_CHANGED);
      return rule;
    },

    /** A person drops a rule. Each request that no rule holds now is released. */
    async drop(companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
      const { rule, release } = await db.transaction(async (tx) => {
        const rule = await dropWithin(tx, companyId, id, actor, reason);
        return { rule, release: await releaseHeldWithin(tx, companyId, rule.id) };
      });
      await releaseAfter(companyId, rule.id, release, RULE_REMOVED);
      return rule;
    },

    accept(companyId: string, id: string, actor: Actor, reason?: string | null): Promise<Rule> {
      return db.transaction((tx) => acceptWithin(tx, companyId, id, actor, reason));
    },

    /**
     * Part 1, Task 9: "Stop asking me for this". A person retires a rule that holds a deliverable.
     *
     * It drops the rule, as a drop does. A request that no rule holds now is released. It returns the dropped row, so
     * the card can undo with a new rule of the same text, act and setting.
     */
    async stopHolding(companyId: string, id: string, actor: Actor): Promise<Rule> {
      const { dropped, release } = await db.transaction(async (tx) => {
        const row = ruleOr404(await repo.findRule(tx, companyId, id), id);
        if (row.retiredAt) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId: id });
        if (row.act !== "send_out_deliverable" || row.status !== "active") throw new ConflictError("This rule holds no deliverable, so there is nothing to stop.", { ruleId: id, act: row.act, status: row.status });
        const dropped = await dropWithin(tx, companyId, id, actor, "The person asked the team to stop asking.");
        log.info("a person stopped a publish hold", { companyId, ruleId: id, businessFunctionId: row.businessFunctionId });
        return { dropped, release: await releaseHeldWithin(tx, companyId, dropped.id) };
      });
      await releaseAfter(companyId, dropped.id, release, RULE_REMOVED);
      return dropped;
    },
  };
}

export type RuleService = ReturnType<typeof createRuleService>;
