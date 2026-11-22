import { z } from "zod";
import { ActKind, RULE_EFFECTS, RuleEffect, RuleSetting, RuleTool } from "../domain/guardrails";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

/**
 * A rule: one sentence from the person that every agent obeys until the person changes it.
 *
 * A change writes a new row that names the row it replaces. So the history of a rule is its rows.
 */

/** Where a rule came from. `proposed` is a rule an agent proposed and a person accepted or has yet to answer. */
export const RULE_SOURCES = ["entry", "guardrail", "person", "proposed"] as const;
export const RuleSource = z.enum(RULE_SOURCES);
export type RuleSource = z.infer<typeof RuleSource>;

/** `proposed` waits for a person. `dropped` is a rule the person removed. */
export const RULE_STATUSES = ["active", "proposed", "dropped"] as const;
export const RuleStatus = z.enum(RULE_STATUSES);
export type RuleStatus = z.infer<typeof RuleStatus>;

/** The sentence. One sentence, so 500 characters is a wide limit. */
const RuleText = z.string().trim().min(1).max(500);
/** Why a row was written. A blank reason is no reason, so the server stores null. */
const RuleReasonText = z.string().trim().max(1000);

/**
 * Part E2: what the product offers to change on a rule that a person trusts.
 *
 * `stop` drops the rule. `sample` changes the rule to the setting it names. `allow_tool` sets the tool of the last
 * approval to Allow, for the rule's function, or for every team on a rule for every team. It writes no rule. The text
 * says what the person allows. The person accepts each one. Nothing changes a rule on its own.
 */
export const RuleOffer = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("stop") }),
    z.object({ kind: z.literal("sample"), setting: RuleSetting }),
    z.object({ kind: z.literal("allow_tool"), tool: RuleTool, text: z.string() }),
  ])
  .meta({ id: "RuleOffer" });
export type RuleOffer = z.infer<typeof RuleOffer>;

/** Part C: the person's own words in one note that said a rule. `sourceId` names the note. */
export const RuleQuote = z
  .object({
    sourceId: z.string(),
    taskId: Id.nullable(),
    quote: z.string(),
    at: z.iso.datetime(),
  })
  .meta({ id: "RuleQuote" });
export type RuleQuote = z.infer<typeof RuleQuote>;

export const Rule = z
  .object({
    id: Id,
    companyId: Id,
    /** The function the rule applies to. Null means every team in the organization. */
    businessFunctionId: Id.nullable(),
    text: z.string(),
    /** Why this row was written: why an agent proposed it, or why a person changed or dropped it. */
    reason: z.string().nullable(),
    /** The act the server holds for this rule. Null means the rule is in the prompt only. */
    act: ActKind.nullable(),
    setting: RuleSetting.nullable(),
    /** `hold` stops the act until a person approves. `allow` lets the named tool through without asking. */
    effect: RuleEffect,
    /** The tool an allow rule lets through. Null on a hold. */
    tool: RuleTool.nullable(),
    source: RuleSource,
    status: RuleStatus,
    /** Approvals with no change asked, in a row. A change asked sets it back to zero. */
    cleanInARow: z.number().int(),
    /** How many times a person asked for a change or refused. */
    changesAsked: z.number().int(),
    /** When the product last offered to change this rule to a sample. Null until a person declined once. */
    lastOfferedAt: z.iso.datetime().nullable(),
    /**
     * What the product offers to change on this rule. Empty when it offers nothing.
     *
     * The server works it out from the count. A person accepts each offer. Nothing changes a rule on its own.
     */
    offers: z.array(RuleOffer),
    /**
     * Deprecated in release 0.1.1. The setting of the first sample offer in `offers`, or null. A web app older than
     * 0.1.1 reads this field during a rolling deploy. Remove it in the release after 0.1.1.
     */
    offer: RuleSetting.nullable(),
    /** Part C: the stage the rule applies to. Null means every stage. */
    stageKey: z.string().nullable(),
    /** Part C: the role the rule applies to. Null means every role. */
    roleKey: z.string().nullable(),
    /** Part C: a yes or no question a review answers to see if work follows the rule. Null means no check. */
    checkQuestion: z.string().nullable(),
    /** Part C: how many notes of the person said this rule. */
    timesSaid: z.number().int(),
    /** Part C: the person's own words, newest last. */
    quotes: z.array(RuleQuote),
    /** Part C: the key of the rule that a later note replaced with this chain. The first row gets it, and each later row copies it. */
    supersedesRuleKey: Id.nullable(),
    /** The row this row replaces. Null on the first row of a rule. */
    replacesRuleId: Id.nullable(),
    /** When a later row replaced this row. Null on the current row. */
    retiredAt: z.iso.datetime().nullable(),
    createdBy: Actor,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Rule" });
export type Rule = z.infer<typeof Rule>;

export const RuleList = z.object({ items: z.array(Rule) }).meta({ id: "RuleList" });

/**
 * What a stop of one rule lets go ahead now. The card and the rules screen show it before the person stops the rule.
 *
 * `scope` is where the rule applies: every team, or one function of one team. `total` counts the pending requests the
 * rule holds now that go ahead after the stop. A request that another rule also holds still waits, so it is left out. `here` and `elsewhere` split them by the function of the request the person reads. Both are null
 * when the read names no request and no function. `cannotUndo` names the acts among them that nobody can undo.
 */
export const RuleHolding = z
  .object({
    ruleId: Id,
    scope: z.enum(["organization", "function"]),
    functionName: z.string().nullable(),
    teamName: z.string().nullable(),
    total: z.number().int().nonnegative(),
    here: z.number().int().nonnegative().nullable(),
    elsewhere: z.number().int().nonnegative().nullable(),
    cannotUndo: z.array(ActKind),
  })
  .meta({ id: "RuleHolding" });
export type RuleHolding = z.infer<typeof RuleHolding>;

/** The acts that nobody can undo once they happen. A stop names them before it lets them go ahead. */
export const ACTS_THAT_CANNOT_BE_UNDONE: readonly ActKind[] = ["merge_pull_request", "retire_agent", "cancel_task", "delete_outside"];
export type RuleList = z.infer<typeof RuleList>;

/** The fields a person or an agent sends to write a rule. */
const ruleFields = {
  businessFunctionId: Id.nullable().optional(),
  text: RuleText,
  reason: RuleReasonText.nullable().optional(),
  act: ActKind.nullable().optional(),
  setting: RuleSetting.nullable().optional(),
  effect: RuleEffect.default("hold"),
  tool: RuleTool.nullable().optional(),
};

/**
 * Whether the effect fits the other fields. An allow rule names one tool and holds no act. A hold rule names no tool.
 *
 * Task A5: only an agent's proposal can still be an allow rule. The person's yes sets the tool to Allow and drops the
 * proposal. A person never writes an allow rule with a tool. See `RULE_CANNOT_ALLOW_A_TOOL`.
 */
export const effectFits = (v: { effect: RuleEffect; act?: ActKind | null | undefined; tool?: RuleTool | null | undefined; setting?: RuleSetting | null | undefined }) =>
  v.effect === "allow" ? !!v.tool && !v.act && !v.setting : !v.tool;
export const EFFECT_MESSAGE = "An allow rule names one tool and holds no act. A hold rule names no tool.";
/** The 400 for a rule that a person writes to allow a tool. The tool's permission says whether a call of it asks. */
export const RULE_CANNOT_ALLOW_A_TOOL = "A rule cannot let the team use a tool without asking. Set the tool to Allow on the Tools page.";

/** Whether the setting fits the act. A preview waits for a person, so a rule never approves one when time runs out. */
export const settingFits = (v: { act?: ActKind | null | undefined; setting?: RuleSetting | null | undefined }) => !(v.act === "approve_preview" && v.setting?.publishAfterHours !== undefined);
export const PREVIEW_HAS_NO_TIME_LIMIT = "A preview waits for a person. It has no time limit.";

/** A person writes a rule. The server sets the source and the status. A rule with no effect is a hold. */
export const RuleCreate = z
  .object(ruleFields)
  .refine(effectFits, { message: EFFECT_MESSAGE })
  .refine(settingFits, { message: PREVIEW_HAS_NO_TIME_LIMIT })
  .meta({ id: "RuleCreate" });
export type RuleCreate = z.infer<typeof RuleCreate>;
/** What a client sends. The effect may be left out, and the server reads it as a hold. */
export type RuleCreateInput = z.input<typeof RuleCreate>;

/** A person changes a rule. A field left out keeps its value from the row it replaces. */
export const RuleChange = z
  .object({
    text: RuleText.optional(),
    /** Why the person changed the rule. It belongs to the new row only. */
    reason: RuleReasonText.nullable().optional(),
    act: ActKind.nullable().optional(),
    setting: RuleSetting.nullable().optional(),
    effect: RuleEffect.optional(),
    tool: RuleTool.nullable().optional(),
    /** Part C: the stage of a person rule. Null means every stage. */
    stageKey: z.string().trim().min(1).max(100).nullable().optional(),
    /** Part C: the role of a person rule. Null means every role. */
    roleKey: z.string().trim().min(1).max(100).nullable().optional(),
    /** Part C: the yes or no question a review answers. Null means no check. */
    checkQuestion: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .meta({ id: "RuleChange" });
export type RuleChange = z.infer<typeof RuleChange>;

/**
 * An agent proposes a rule. Only the person makes it active.
 *
 * The reason is required. The server checks it, so a missing or blank reason gets one plain sentence back.
 * The effect is required too. A proposal says whether it holds an act or allows one tool.
 */
export const RuleProposal = z
  .object({ ...ruleFields, effect: z.enum(RULE_EFFECTS, { error: "Say what the rule does: effect hold or effect allow." }) })
  .refine(effectFits, { message: EFFECT_MESSAGE })
  .refine(settingFits, { message: PREVIEW_HAS_NO_TIME_LIMIT })
  .meta({
    id: "RuleProposal",
    description:
      "An agent proposes a rule. The server requires `reason` and `effect`. A proposal with no reason, a blank reason or no effect gets 400.",
  });

/** A person drops or accepts a rule, and may say why. */
export const RuleReason = z.object({ reason: RuleReasonText.nullable().optional() }).meta({ id: "RuleReason" });
export type RuleReason = z.infer<typeof RuleReason>;
export type RuleProposal = z.infer<typeof RuleProposal>;

/**
 * What the server answers an act path that asks whether a rule holds the act.
 *
 * `allow` means no rule holds it. `sample_allow` is a rule on a sample that lets this one through. An act path treats
 * it as `allow`, and a log can tell them apart. `wait` opens the approval and refuses the act.
 */
export const HOLD_DECISIONS = ["allow", "sample_allow", "wait"] as const;
export const HoldDecision = z.enum(HOLD_DECISIONS);
export type HoldDecision = z.infer<typeof HoldDecision>;

/** Part C, Task C4: the newest words of the person for one rule, with the task they were said on. */
export const LearnedQuote = z
  .object({
    quote: z.string(),
    taskId: Id.nullable(),
    /** The identifier of the task, for the link. Null when the task is gone. */
    taskIdentifier: z.string().nullable(),
    at: z.iso.datetime(),
  })
  .meta({ id: "LearnedQuote" });
export type LearnedQuote = z.infer<typeof LearnedQuote>;

/** Part C, Task C4: one person rule, by its key. `createdAt` is when the first row of the chain was written. */
export const LearnedRule = z
  .object({
    key: Id,
    createdAt: z.iso.datetime(),
    rule: Rule,
    newestQuote: LearnedQuote.nullable(),
  })
  .meta({ id: "LearnedRule" });
export type LearnedRule = z.infer<typeof LearnedRule>;

/**
 * Part C, Task C4: what the team learned from the person. `items` holds the active person rules. `removed` holds
 * the person rules that the person removed in the last 30 days. `stages` and `roles` are what an edit can choose.
 */
export const LearnedRuleList = z
  .object({
    items: z.array(LearnedRule),
    removed: z.array(LearnedRule),
    stages: z.array(z.object({ key: z.string(), name: z.string() })),
    roles: z.array(z.object({ key: z.string() })),
  })
  .meta({ id: "LearnedRuleList" });
export type LearnedRuleList = z.infer<typeof LearnedRuleList>;

/**
 * Part K, Task K1: how often the person repeated themself. `notes` counts the notes of the window with a hit of
 * kind `new`, `repeat`, `replaces` or `none`, one per source. `repeated` counts the notes with a `repeat` hit.
 */
export const RepeatRate = z
  .object({
    days: z.number().int().positive(),
    notes: z.number().int().nonnegative(),
    repeated: z.number().int().nonnegative(),
  })
  .meta({ id: "RepeatRate" });
export type RepeatRate = z.infer<typeof RepeatRate>;

/** Plan Part L, Task L4: what a replay of a function's notes does. A dry run writes nothing. */
export const ReplayNotesRequest = z
  .object({
    dryRun: z.boolean(),
  })
  .meta({ id: "ReplayNotesRequest" });
export type ReplayNotesRequest = z.infer<typeof ReplayNotesRequest>;

/** The notes of the person in one function that have no outcome hit. A replay calls the distiller once for each. */
export const ReplayNotesCount = z
  .object({
    notes: z.number().int().nonnegative(),
  })
  .meta({ id: "ReplayNotesCount" });
export type ReplayNotesCount = z.infer<typeof ReplayNotesCount>;

/**
 * One note of a replay. `outcome` is the hit the note got, or would get in a dry run. `failed`: the distiller gave
 * no answer, and the note keeps no outcome. `rule` is the rule the note made, repeated or would make.
 */
export const ReplayNotesItem = z
  .object({
    sourceId: z.string(),
    at: z.iso.datetime(),
    note: z.string(),
    outcome: z.enum(["new", "repeat", "replaces", "none", "failed"]),
    rule: z.string().nullable(),
    stage: z.string().nullable(),
    role: z.string().nullable(),
    check: z.string().nullable(),
  })
  .meta({ id: "ReplayNotesItem" });
export type ReplayNotesItem = z.infer<typeof ReplayNotesItem>;

export const ReplayNotesResult = z
  .object({
    dryRun: z.boolean(),
    notes: z.number().int().nonnegative(),
    items: z.array(ReplayNotesItem),
  })
  .meta({ id: "ReplayNotesResult" });
export type ReplayNotesResult = z.infer<typeof ReplayNotesResult>;
