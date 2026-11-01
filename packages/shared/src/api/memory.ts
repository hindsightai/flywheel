import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * Part 5, Task 5.3: an agent's look-back on a deliverable that was sent back or failed a review.
 *
 * Memory keeps one look-back per task and agent. A second one replaces the first.
 */
export const LookbackRecord = z
  .object({
    taskId: Id,
    /** What the person or the reviewer asked for. */
    whatWentWrong: z.string().trim().min(1).max(2000),
    /** The cause in the agent's own work. */
    why: z.string().trim().min(1).max(2000),
    /** What the agent will do differently. */
    nextTime: z.string().trim().min(1).max(2000),
  })
  .meta({ id: "LookbackRecord" });
export type LookbackRecord = z.infer<typeof LookbackRecord>;

/** What the route answers: the memory's stable id. */
export const Lookback = z
  .object({
    taskId: Id,
    documentId: z.string(),
  })
  .meta({ id: "Lookback" });
export type Lookback = z.infer<typeof Lookback>;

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
