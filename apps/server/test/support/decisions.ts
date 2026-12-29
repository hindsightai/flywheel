import { newId, type Tx } from "@hindsightai/db";
import type { Actor, ApprovePayload, DecisionResult, TaskInteraction } from "@hindsightai/shared";
import { insertInteraction, toTaskInteraction } from "../../src/repos/interactions";
import { insertActivity } from "../../src/repos/task-activity";
import type { TestContext } from "./harness";

export function requestedInteraction(result: DecisionResult): TaskInteraction {
  if (!("id" in result)) throw new Error("Expected an interaction, received " + result.disposition);
  return result;
}

/** Reproduce pre-cutover records, including duplicates and effects now unavailable to agents. */
export async function seedApproval(ctx: TestContext, tx: Tx, companyId: string, taskId: string, payload: ApprovePayload,
  actor: Actor | null, runId: string | null = null) {
  const row = await insertInteraction(tx, { id: newId(), companyId, taskId, kind: "approve", status: "pending",
    title: payload.title, payload, requestedByAgentId: actor?.kind === "agent" ? actor.id : null, sourceRunId: runId,
    delivery: "not_applicable", pendingSince: new Date() });
  await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: actor?.kind ?? null, actorId: actor?.id ?? null,
    kind: "approval_requested", data: { interactionId: row.id, title: payload.title } });
  await ctx.services.governance.recompute(tx, companyId, taskId);
  return toTaskInteraction(row);
}
