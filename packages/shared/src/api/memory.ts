import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * Part 5, Task 5.3: an agent's look-back on a deliverable that was sent back or failed a review.
 *
 * Memory keeps one look-back per task and agent. A second one replaces the first.
 *
 * Part E1: with `workProductId`, the look-back is about the result of that piece of work. The agent names the
 * number, the parts of the piece that explain it, and what the team does next time. The server adds the readings
 * with their dates and the team's median. Memory keeps one such look-back per piece and number.
 */
export const LookbackRecord = z
  .object({
    taskId: Id.optional(),
    /** Part E1: the piece of work whose result this look-back explains. */
    workProductId: Id.optional(),
    /** Part E1: the key of the number the look-back explains. It may be left out when the piece has readings of one number only. */
    measureKey: z.string().trim().min(1).max(64).optional(),
    /** What the person or the reviewer asked for. */
    whatWentWrong: z.string().trim().min(1).max(2000).optional(),
    /** The cause in the agent's own work. */
    why: z.string().trim().min(1).max(2000).optional(),
    /** Part E1: the parts of the piece that explain the number, and the point in the piece where a number changed. */
    parts: z.string().trim().min(1).max(2000).optional(),
    /** What the agent, or the team, will do differently. */
    nextTime: z.string().trim().min(1).max(2000),
  })
  .superRefine((input, ctx) => {
    if (input.workProductId) {
      if (!input.parts) ctx.addIssue({ code: "custom", path: ["parts"], message: "Give parts: the parts of the piece that explain the number." });
      return;
    }
    if (!input.taskId) ctx.addIssue({ code: "custom", path: ["taskId"], message: "Give taskId, or give workProductId for a look-back on a result." });
    if (!input.whatWentWrong) ctx.addIssue({ code: "custom", path: ["whatWentWrong"], message: "Give whatWentWrong." });
    if (!input.why) ctx.addIssue({ code: "custom", path: ["why"], message: "Give why." });
  })
  .meta({ id: "LookbackRecord" });
export type LookbackRecord = z.infer<typeof LookbackRecord>;

/**
 * What the route answers: the memory's stable id.
 *
 * Part E1: a look-back on a result also answers the piece, the number, its median, and whether the piece's
 * latest reading is above (`high`) or below (`low`) the median. `result` is null when no other piece has a
 * reading of the number, or when the reading equals the median.
 */
export const Lookback = z
  .object({
    taskId: Id.nullable(),
    documentId: z.string(),
    workProductId: Id.optional(),
    measureKey: z.string().optional(),
    median: z.number().nullable().optional(),
    result: z.enum(["high", "low"]).nullable().optional(),
  })
  .meta({ id: "Lookback" });
export type Lookback = z.infer<typeof Lookback>;

/**
 * Part D1: `recall`. An agent searches its team's memory with a query.
 *
 * The tags narrow the search. Each tag must be a function, routine, entity or kind tag of the agent's team, a tag of
 * the outcome (PRD 4.15.5) such as `hypothesis:<slug>`, or one of the agent's own read tags. A memory must carry every
 * tag given.
 */
export const AgentRecall = z
  .object({
    query: z.string().trim().min(1).max(2000),
    tags: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  })
  .meta({ id: "AgentRecall" });
export type AgentRecall = z.infer<typeof AgentRecall>;

/** One memory that a recall found: its text, the date it was true or was told, and its tags. */
export const RecalledMemory = z
  .object({
    id: z.string(),
    text: z.string(),
    /** When the fact was true, else when the team told it to memory. Null when memory has neither. */
    date: z.string().nullable(),
    tags: z.array(z.string()),
  })
  .meta({ id: "RecalledMemory" });
export type RecalledMemory = z.infer<typeof RecalledMemory>;

/** What `recall` answers: the memories, up to 2,000 tokens, most relevant first. */
export const AgentRecallResult = z
  .object({ items: z.array(RecalledMemory) })
  .meta({ id: "AgentRecallResult" });
export type AgentRecallResult = z.infer<typeof AgentRecallResult>;

/**
 * Part 5, Task 5.4: the retain mission of every organization's bank. One bank serves every team, so it is one text.
 *
 * It names what to keep and what never to keep. Hindsight reads it when it extracts facts from an event.
 */
export const BANK_RETAIN_MISSION = [
  "Keep what a team can learn from.",
  "Keep each decision, with who made it and why.",
  "Keep each result, with its number and the date it was true.",
  "Keep each correction from a person. It replaces the fact it corrects.",
  "Keep each lesson from an agent's look-back: what went wrong, why, and what changes next time.",
  "Never keep a status change, a greeting or an instruction that only repeats an earlier one.",
  "Never keep raw tool output.",
  "Never keep a secret, a key, a token or a password.",
].join("\n");

/** Part 5, Task 5.4: Hindsight's memory defense redacts secrets and personal data before a fact is kept. */
export const BANK_MEMORY_DEFENSE: { enabled: boolean; rules: { on: string; action: "redact" }[] } = {
  enabled: true,
  rules: [{ on: "sensitive_data", action: "redact" }],
};

/** Part 5, Task 5.6: one mental model, as the team page shows it. Hindsight writes the content as markdown. */
export const LearnedModel = z
  .object({
    id: z.string(),
    name: z.string(),
    /** Empty until the first refresh writes it. */
    content: z.string(),
    /** UTC ISO time of the last refresh, or null. */
    lastRefreshedAt: z.string().nullable(),
    /** The tags the model or the page reads. */
    tags: z.array(z.string()).optional(),
    /**
     * PRD 4.15.3 and 4.15.4: the page of the function, when this is a page. `id` is the page id for a retire.
     * `team` is true for a page the team keeps, which the person can retire. Null for the three fixed models.
     */
    page: z.object({ id: Id, kind: z.enum(["north-star", "tried", "effects", "hypothesis", "goal", "team"]), team: z.boolean() }).nullable().optional(),
  })
  .meta({ id: "LearnedModel" });
export type LearnedModel = z.infer<typeof LearnedModel>;

/** What the team learned: "What works", the models of identity values, and the caller's own model. */
export const LearnedList = z.object({ items: z.array(LearnedModel) }).meta({ id: "LearnedList" });
export type LearnedList = z.infer<typeof LearnedList>;

/** A person corrects one model in their own words. */
export const LearnedCorrectionCreate = z
  .object({
    businessFunctionId: Id,
    modelId: z.string().trim().min(1).max(200),
    text: z.string().trim().min(1).max(2000),
  })
  .meta({ id: "LearnedCorrectionCreate" });
export type LearnedCorrectionCreate = z.infer<typeof LearnedCorrectionCreate>;

/** What the route answers: the memory's stable id, and the model it refreshes. */
export const LearnedCorrection = z
  .object({
    documentId: z.string(),
    modelId: z.string(),
  })
  .meta({ id: "LearnedCorrection" });
export type LearnedCorrection = z.infer<typeof LearnedCorrection>;
