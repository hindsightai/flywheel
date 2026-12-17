import { z } from "zod";
import { ConnectorKindKey } from "../connectors/kinds";
import { Id } from "../domain/slug";

/**
 * Part 1: one way to do better. It holds nothing and never counts in "Waiting on you".
 *
 * A `connection` is an open connect task that holds nothing: a recommended tool from the entry, or a tool the lead
 * raised with suggest_connection. An `ask` is an open setup question that does not block.
 */
export const Improvement = z
  .object({
    kind: z.enum(["connection", "ask"]),
    taskId: Id,
    identifier: z.string(),
    businessFunctionId: Id,
    /** The tool or the question, in the words of the job. */
    label: z.string(),
    /** The kind of tool. Null for an ask. */
    connectorKind: ConnectorKindKey.nullable(),
    /** What it makes possible. */
    unlocks: z.string(),
    /** What the team does without it now. Empty when the entry names nothing. */
    fallback: z.string(),
    /** The lead's reason, when the lead raised it. */
    why: z.string().nullable(),
    /** What going without it costs, in the team's own words, when the lead raised it. */
    cost: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Improvement" });
export type Improvement = z.infer<typeof Improvement>;

export const ImprovementList = z.object({ items: z.array(Improvement) }).meta({ id: "ImprovementList" });
export type ImprovementList = z.infer<typeof ImprovementList>;

/**
 * What suggest_connection takes. Give `slotKey` for a slot the entry names, or `kind` for any kind of tool.
 * `why` says what the team could not do without it. `cost` says what that cost, in the team's own numbers.
 */
export const ConnectionSuggestion = z
  .object({
    businessFunctionId: Id,
    slotKey: z.string().min(1).max(64).optional(),
    kind: ConnectorKindKey.optional(),
    /** The tool of the kind the lead knows the work needs, such as `github`. The connect task picks it first. */
    tool: z.string().trim().min(1).max(64).optional(),
    why: z.string().trim().min(1).max(500),
    cost: z.string().trim().min(1).max(500),
  })
  .refine((input) => Boolean(input.slotKey) !== Boolean(input.kind), { message: "Give slotKey or kind, not both", path: ["slotKey"] })
  .meta({ id: "ConnectionSuggestion" });
export type ConnectionSuggestion = z.infer<typeof ConnectionSuggestion>;
