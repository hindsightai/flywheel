import { z } from "zod";
import { Id } from "../domain/slug";

export const BudgetScopeKind = z.enum(["company", "project", "agent"]);
export type BudgetScopeKind = z.infer<typeof BudgetScopeKind>;
export const BudgetWindowKind = z.enum(["day", "week", "month"]);
export type BudgetWindowKind = z.infer<typeof BudgetWindowKind>;
/**
 * What a budget does about usage it cannot put a price on.
 *
 * `allow` is the default, and the default matters because not every harness reports a cost. Codex reports none
 * at all, so every one of its runs is unpriced however little it has used. Under `block` that stopped the agent
 * on its second run, with a sentence about pricing and a budget barely touched. A budget exists to stop spending
 * over a limit; a missing number is a gap in the measurement, and an operator who wants work held for it says so
 * by choosing `block`.
 */
export const UnpricedUsagePolicy = z.enum(["block", "allow"]);
export type UnpricedUsagePolicy = z.infer<typeof UnpricedUsagePolicy>;

const Cents = z.number().int().min(0);

export const BudgetPolicy = z
  .object({
    id: Id,
    companyId: Id,
    scopeKind: BudgetScopeKind,
    scopeId: Id,
    scopeName: z.string(),
    windowKind: BudgetWindowKind,
    amountCents: Cents,
    reservationCents: Cents,
    warnPercent: z.number().int().min(1).max(99),
    hardStopEnabled: z.boolean(),
    unpricedUsagePolicy: UnpricedUsagePolicy,
    isActive: z.boolean(),
    /** Computed for the current window. */
    observedCents: z.number().min(0),
    heldCents: z.number().min(0),
    unpricedEventCount: z.number().int().min(0),
    windowStart: z.iso.datetime(),
    windowEnd: z.iso.datetime(),
    state: z.enum(["ok", "warning", "hard_stop"]),
    pausedForBudget: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "BudgetPolicy" });
export type BudgetPolicy = z.infer<typeof BudgetPolicy>;

/** One policy per scope and window; saving amount 0 deactivates it. */
export const BudgetPolicyUpsert = z
  .object({
    scopeKind: BudgetScopeKind,
    scopeId: Id,
    windowKind: BudgetWindowKind.default("month"),
    amountCents: Cents,
    reservationCents: Cents.default(0),
    warnPercent: z.number().int().min(1).max(99).default(80),
    hardStopEnabled: z.boolean().default(true),
    unpricedUsagePolicy: UnpricedUsagePolicy.default("allow"),
  })
  .meta({ id: "BudgetPolicyUpsert" });
export type BudgetPolicyUpsert = z.infer<typeof BudgetPolicyUpsert>;
export type BudgetPolicyUpsertInput = z.input<typeof BudgetPolicyUpsert>;

export const BudgetIncident = z
  .object({
    id: Id,
    companyId: Id,
    policyId: Id,
    scopeKind: BudgetScopeKind,
    scopeId: Id,
    scopeName: z.string(),
    windowKind: BudgetWindowKind,
    windowStart: z.iso.datetime(),
    windowEnd: z.iso.datetime(),
    thresholdKind: z.enum(["warn", "hard"]),
    amountLimitCents: Cents,
    amountObservedCents: z.number().min(0),
    /** The amount the inbox proposes: observed + 25%, rounded up to the next whole dollar, at least a dollar over the limit. */
    suggestedAmountCents: Cents,
    status: z.enum(["open", "resolved", "dismissed"]),
    resolution: z.enum(["keep_paused", "raise_budget_and_resume"]).nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "BudgetIncident" });
export type BudgetIncident = z.infer<typeof BudgetIncident>;

/**
 * The answers an incident takes, and each one belongs to a kind of incident.
 *
 * `keep_paused` answers a hard stop, which is the only kind that pauses anything. `dismiss_warning` answers a
 * warning: the operator reads it, leaves the budget as it is, and the warning stops asking. A warning offered
 * "Keep paused" for a scope that was running, so the operator could answer a question about a pause that did
 * not exist.
 */
export const BudgetIncidentResolve = z
  .discriminatedUnion("action", [
    z.object({ action: z.literal("keep_paused") }),
    z.object({ action: z.literal("dismiss_warning") }),
    z.object({ action: z.literal("raise_budget_and_resume"), amountCents: Cents.min(1) }),
  ])
  .meta({ id: "BudgetIncidentResolve" });
export type BudgetIncidentResolve = z.infer<typeof BudgetIncidentResolve>;

export const BudgetOverview = z
  .object({ policies: z.array(BudgetPolicy), incidents: z.array(BudgetIncident), pausedAgentCount: z.number().int(), pausedProjectCount: z.number().int() })
  .meta({ id: "BudgetOverview" });
export type BudgetOverview = z.infer<typeof BudgetOverview>;

export const BudgetScopeQuery = z.object({ scopeKind: BudgetScopeKind.optional(), scopeId: Id.optional() });
export type BudgetScopeQuery = z.infer<typeof BudgetScopeQuery>;
