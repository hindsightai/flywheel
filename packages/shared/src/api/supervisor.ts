import { z } from "zod";
import { Id } from "../domain/slug";
import { BlockedReasonCode, BlockedReasonParams } from "./blockers";

export const SupervisorActionKind = z.enum(["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke"]);
export type SupervisorActionKind = z.infer<typeof SupervisorActionKind>;

/** `code` + `params` render through `blocked.<code>` on the web; no sentence is stored. */
export const SupervisorAction = z
  .object({ id: Id, companyId: Id, taskId: Id.nullable(), runId: Id.nullable(), agentId: Id.nullable(), cause: BlockedReasonCode, action: SupervisorActionKind, code: BlockedReasonCode, params: BlockedReasonParams, createdAt: z.iso.datetime() })
  .meta({ id: "SupervisorAction" });
export type SupervisorAction = z.infer<typeof SupervisorAction>;

export const SupervisorActionList = z.object({ items: z.array(SupervisorAction) }).meta({ id: "SupervisorActionList" });
export type SupervisorActionList = z.infer<typeof SupervisorActionList>;
