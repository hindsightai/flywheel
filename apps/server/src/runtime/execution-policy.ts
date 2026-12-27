import type { AssignmentOrigin } from "../repos/assignment-origin";
export type RunPolicy =
  | { kind: "lookback"; skillMode: "lookback"; workProductId: string; generation: number }
  | { kind: "standard"; skillMode: "standard" | "legacy-direct" }
  | { kind: "delivery"; skillMode: "delivery"; phase: "owner" | "deliveryReview"; generation: number };

export const STANDARD_RUN = { kind: "standard", skillMode: "standard" } as const;

export function classifyExecution(origin: AssignmentOrigin, phase: "owner" | "deliveryReview" = "owner", generation = 0): RunPolicy {
  if (origin === "ordinary") return STANDARD_RUN;
  if (origin === "legacy-direct") return { kind: "standard", skillMode: "legacy-direct" };
  return { kind: "delivery", skillMode: "delivery", phase, generation };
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
    (policy.kind === "delivery" && policy.phase === "owner" && record.phase === policy.phase && record.generation === policy.generation);
}
