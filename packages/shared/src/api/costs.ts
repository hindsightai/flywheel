import { z } from "zod";
import { Id } from "../domain/slug";

/** `included`: a subscription already paid for it, so there is no marginal cost. `unpriced`: nothing could price it. */
export const CostStatus = z.enum(["reported", "estimated", "unpriced", "included"]);
export type CostStatus = z.infer<typeof CostStatus>;

const Tokens = z.number().int().min(0);
const Cents = z.number().min(0);

export const CostEvent = z
  .object({
    id: Id,
    companyId: Id,
    agentId: Id.nullable(),
    taskId: Id.nullable(),
    projectId: Id.nullable(),
    runId: Id.nullable(),
    provider: z.string(),
    model: z.string(),
    inputTokens: Tokens,
    cachedInputTokens: Tokens,
    cacheWriteTokens: Tokens,
    outputTokens: Tokens,
    costCents: Cents,
    status: CostStatus,
    pricingVersion: z.string().nullable(),
    occurredAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "CostEvent" });
export type CostEvent = z.infer<typeof CostEvent>;

/** A manual event (Paperclip `POST /companies/:id/cost-events`); the `run:` idempotency namespace is reserved for runs. */
export const CostEventCreate = z
  .object({
    agentId: Id.nullable().default(null),
    taskId: Id.nullable().default(null),
    provider: z.string().trim().min(1).max(64),
    model: z.string().trim().min(1).max(128),
    inputTokens: Tokens.default(0),
    cachedInputTokens: Tokens.default(0),
    cacheWriteTokens: Tokens.default(0),
    outputTokens: Tokens.default(0),
    costCents: z.number().int().min(0).nullable().default(null),
    idempotencyKey: z.string().trim().min(1).max(200).refine((k) => !k.startsWith("run:"), "run: keys are reserved").optional(),
    occurredAt: z.iso.datetime().optional(),
  })
  .meta({ id: "CostEventCreate" });
export type CostEventCreate = z.infer<typeof CostEventCreate>;
export type CostEventCreateInput = z.input<typeof CostEventCreate>;

/** Inclusive from, exclusive to; both optional, default = the current UTC month to date. */
export const CostRangeQuery = z.object({ from: z.iso.datetime().optional(), to: z.iso.datetime().optional() });
export type CostRangeQuery = z.infer<typeof CostRangeQuery>;

export const CostSummary = z
  .object({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    costCents: Cents,
    eventCount: z.number().int(),
    estimatedEventCount: z.number().int(),
    unpricedEventCount: z.number().int(),
    /** A subscription paid for these, so they cost zero. They are never a reason to stop the work. */
    includedEventCount: z.number().int(),
    inputTokens: Tokens,
    cachedInputTokens: Tokens,
    cacheWriteTokens: Tokens,
    outputTokens: Tokens,
    runCount: z.number().int(),
  })
  .meta({ id: "CostSummary" });
export type CostSummary = z.infer<typeof CostSummary>;

/** `includedEventCount` is this row's share of the plan: the table says so beside a row that cost nothing. */
export const CostBreakdownRow = z
  .object({ key: z.string().nullable(), label: z.string(), costCents: Cents, eventCount: z.number().int(), unpricedEventCount: z.number().int(), includedEventCount: z.number().int(), inputTokens: Tokens, cachedInputTokens: Tokens, outputTokens: Tokens, runCount: z.number().int() })
  .meta({ id: "CostBreakdownRow" });
export type CostBreakdownRow = z.infer<typeof CostBreakdownRow>;

export const CostBreakdownBy = z.enum(["agent", "model", "provider", "project", "user"]);
export type CostBreakdownBy = z.infer<typeof CostBreakdownBy>;

export const CostBreakdown = z.object({ by: CostBreakdownBy, from: z.iso.datetime(), to: z.iso.datetime(), rows: z.array(CostBreakdownRow) }).meta({ id: "CostBreakdown" });
export type CostBreakdown = z.infer<typeof CostBreakdown>;

/** The task and its subtasks. */
export const TaskCost = z
  .object({ taskId: Id, costCents: Cents, runCount: z.number().int(), inputTokens: Tokens, outputTokens: Tokens, unpricedEventCount: z.number().int(), includedEventCount: z.number().int() })
  .meta({ id: "TaskCost" });
export type TaskCost = z.infer<typeof TaskCost>;
