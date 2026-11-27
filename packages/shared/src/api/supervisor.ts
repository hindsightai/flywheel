import { z } from "zod";

/** The kinds of act that the job records. */
export const SupervisorActionKind = z.enum(["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke", "paged", "woke_with_instructions", "paused", "resumed", "cleared_error", "cancelled_run", "retried_run", "force_released", "raised_budget", "reassigned", "finding"]);
export type SupervisorActionKind = z.infer<typeof SupervisorActionKind>;
