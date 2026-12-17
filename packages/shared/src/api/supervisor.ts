import { z } from "zod";

/** The kinds of act that the job records. */
export const SupervisorActionKind = z.enum(["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke", "paged"]);
export type SupervisorActionKind = z.infer<typeof SupervisorActionKind>;
