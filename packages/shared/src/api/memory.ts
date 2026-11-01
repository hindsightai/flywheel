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
