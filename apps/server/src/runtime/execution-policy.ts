import { ReviewRecord } from "../repos/assignment-review";
import { ConflictError } from "../errors";

export type RunPolicy =
  | { kind: "standard"; skillMode: "standard" | "legacy-direct" }
  | { kind: "delivery"; skillMode: "delivery"; phase: "owner" | "deliveryReview"; generation: number };

export const STANDARD_RUN = { kind: "standard", skillMode: "standard" } as const;

/** Creation selects the protocol. Corrections to previously delivered child results inherit review. The agent's editable text plays no part. */
export function classifyExecution(created: Record<string, unknown>, review: unknown, current: boolean, deliveredChild = false): RunPolicy {
  if (created.assignmentMode === undefined && !deliveredChild)
    return created.directAssignment === true ? { kind: "standard", skillMode: "legacy-direct" } : STANDARD_RUN;
  if (created.assignmentMode !== undefined && (created.directAssignment !== true || created.assignmentMode !== "delivery-v1"))
    throw new ConflictError("Unsupported assignment mode. Check the task creation record before retrying.");
  const state = ReviewRecord.optional().safeParse(review);
  if (!state.success) throw new ConflictError("Invalid assignment review. Check the current review revision before retrying.");
  const reviewing = state.data?.status === "reviewing" || state.data?.status === "accepted";
  return { kind: "delivery", skillMode: "delivery", phase: current && reviewing ? "deliveryReview" : "owner",
    generation: state.data?.generation ?? 0 };
}

const POLICY_VERSION = 1;

export function executionRecord(policy: RunPolicy, charterRevisionId: string | null) {
  return { version: POLICY_VERSION, ...policy, charterRevisionId };
}

/** A charter edit is handled by the existing system-prompt hash. A change of duty requires a new session. */
export function compatibleExecution(previous: unknown, policy: RunPolicy) {
  if (!previous || typeof previous !== "object") return false;
  const record = previous as Record<string, unknown>;
  if (record.version !== POLICY_VERSION || record.kind !== policy.kind || record.skillMode !== policy.skillMode) return false;
  return policy.kind === "standard" ||
    (policy.phase === "owner" && record.phase === policy.phase && record.generation === policy.generation);
}
