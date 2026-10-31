import { z } from "zod";
import { ActKind, RuleSetting } from "../domain/guardrails";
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
    source: RuleSource,
    status: RuleStatus,
    /** Approvals with no change asked, in a row. A change asked sets it back to zero. */
    cleanInARow: z.number().int(),
    /** How many times a person asked for a change or refused. */
    changesAsked: z.number().int(),
    /** When the product last offered to change this rule to a sample. Null until a person declined once. */
    lastOfferedAt: z.iso.datetime().nullable(),
    /**
     * The setting the product offers to change this rule to, or null when it offers nothing.
     *
     * The server works it out from the count. A person accepts by changing the rule. Nothing changes a rule on its own.
     */
    offer: RuleSetting.nullable(),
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
export type RuleList = z.infer<typeof RuleList>;

/** A person writes a rule. The server sets the source and the status. */
export const RuleCreate = z
  .object({
    businessFunctionId: Id.nullable().optional(),
    text: RuleText,
    reason: RuleReasonText.nullable().optional(),
    act: ActKind.nullable().optional(),
    setting: RuleSetting.nullable().optional(),
  })
  .meta({ id: "RuleCreate" });
export type RuleCreate = z.infer<typeof RuleCreate>;

/** A person changes a rule. A field left out keeps its value from the row it replaces. */
export const RuleChange = z
  .object({
    text: RuleText.optional(),
    /** Why the person changed the rule. It belongs to the new row only. */
    reason: RuleReasonText.nullable().optional(),
    act: ActKind.nullable().optional(),
    setting: RuleSetting.nullable().optional(),
  })
  .meta({ id: "RuleChange" });
export type RuleChange = z.infer<typeof RuleChange>;

/**
 * An agent proposes a rule. Only the person makes it active.
 *
 * The reason is required. The server checks it, so a missing or blank reason gets one plain sentence back.
 */
export const RuleProposal = RuleCreate.meta({
  id: "RuleProposal",
  description: "An agent proposes a rule. The server requires `reason`: a proposal with no reason, or a blank one, gets 400.",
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
