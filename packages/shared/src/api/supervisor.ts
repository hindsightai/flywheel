import { z } from "zod";
import { Id } from "../domain/slug";
import { BlockedReasonCode, BlockedReasonParams } from "./blockers";

/** The four P3 rules' acts, and from P7 what the supervisor agent does through the ordinary door. */
export const SupervisorActionKind = z.enum(["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke", "paged", "woke_with_instructions", "paused", "resumed", "cleared_error", "cancelled_run", "retried_run", "force_released", "raised_budget", "reassigned", "finding"]);
export type SupervisorActionKind = z.infer<typeof SupervisorActionKind>;

/** `code` + `params` render through `blocked.<code>` on the web; no sentence is stored. */
export const SupervisorAction = z
  .object({ id: Id, companyId: Id, taskId: Id.nullable(), runId: Id.nullable(), agentId: Id.nullable(), cause: BlockedReasonCode, action: SupervisorActionKind, code: BlockedReasonCode, params: BlockedReasonParams, createdAt: z.iso.datetime() })
  .meta({ id: "SupervisorAction" });
export type SupervisorAction = z.infer<typeof SupervisorAction>;

export const SupervisorActionList = z.object({ items: z.array(SupervisorAction) }).meta({ id: "SupervisorActionList" });
export type SupervisorActionList = z.infer<typeof SupervisorActionList>;
