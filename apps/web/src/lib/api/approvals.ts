import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Approval, ApprovalComment, ApprovalDetail, ApprovalList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { approveHire, declineHire } from "./inbox";
import { queryKeys } from "./keys";

export type ApprovalStatusFilter = "pending" | "all";

/** Enough of an approval to decide where its buttons post: the row, the detail, and the inbox decision all satisfy it. */
export type DecidableApproval = Pick<Approval, "id" | "kind" | "subject" | "payload">;

/**
 * The agent a hire approval would start, or null when this is not a hire.
 *
 * A hire has two records — the `pending_approval` agent and the `hire_agent` approval — and only the agent door
 * (`/agents/{id}/approve|decline`) resolves both. The generic approval route has no hire awareness: it would mark the
 * approval decided and leave the agent pending for ever. Both typed signals are read here, in one place, so the
 * renderer that shows a hire and the request that answers it can never disagree about what the row is.
 */
export function hireAgentId(approval: DecidableApproval): string | null {
  if (approval.kind !== "hire_agent" && approval.subject.kind !== "hire") return null;
  const agentId = approval.payload.agentId;
  return typeof agentId === "string" ? agentId : null;
}

export async function fetchApprovals(companyId: string, status: ApprovalStatusFilter, signal?: AbortSignal): Promise<Approval[]> {
  return (await apiFetch(`/companies/${companyId}/approvals?status=${status}`, { schema: ApprovalList, ...(signal ? { signal } : {}) })).items;
}

export function fetchApproval(companyId: string, approvalId: string, signal?: AbortSignal): Promise<ApprovalDetail> {
  return apiFetch(`/companies/${companyId}/approvals/${approvalId}`, { schema: ApprovalDetail, ...(signal ? { signal } : {}) });
}

export function decideApproval(
  companyId: string,
  approval: DecidableApproval,
  verb: "approve" | "reject" | "request-revision",
  decisionNote: string,
  /** On a team proposal: the hires the operator left ticked. Omitted sends the body this route has always taken. */
  approvedHires?: readonly string[] | undefined,
): Promise<unknown> {
  const hired = hireAgentId(approval);
  if (hired && verb !== "request-revision") return verb === "approve" ? approveHire(companyId, hired) : declineHire(companyId, hired);
  return apiFetch(`/companies/${companyId}/approvals/${approval.id}/${verb}`, { method: "POST", body: { decisionNote, ...(approvedHires ? { approvedHires } : {}) }, schema: Approval });
}

export function commentOnApproval(companyId: string, approvalId: string, body: string): Promise<ApprovalComment> {
  return apiFetch(`/companies/${companyId}/approvals/${approvalId}/comments`, { method: "POST", body: { body }, schema: ApprovalComment });
}

export function useApprovals(companyId: string, status: ApprovalStatusFilter) {
  return useQuery({ queryKey: queryKeys.approvals(companyId, status), queryFn: ({ signal }) => fetchApprovals(companyId, status, signal) });
}

export function useApproval(companyId: string, approvalId: string) {
  return useQuery({ queryKey: queryKeys.approval(companyId, approvalId), queryFn: ({ signal }) => fetchApproval(companyId, approvalId, signal) });
}

/** One invalidation of the company covers the inbox, the badge, the overview, the approval, and every task it held. */
function useCompanyMutation<T>(companyId: string, mutationFn: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * What Approve takes: the approval, or the approval and the hires still ticked on a team proposal.
 *
 * The bare approval stays valid because most approvals have nothing to tick, and a proposal with everybody ticked
 * sends the same request it always did.
 */
export type ApproveInput = DecidableApproval | { approval: DecidableApproval; approvedHires: readonly string[] };

export const useApproveApproval = (companyId: string) =>
  useCompanyMutation(companyId, (input: ApproveInput) =>
    "approval" in input ? decideApproval(companyId, input.approval, "approve", "", input.approvedHires) : decideApproval(companyId, input, "approve", ""),
  );
export const useRejectApproval = (companyId: string) => useCompanyMutation(companyId, (approval: DecidableApproval) => decideApproval(companyId, approval, "reject", ""));
export const useRequestRevision = (companyId: string) =>
  useCompanyMutation(companyId, ({ approval, decisionNote }: { approval: DecidableApproval; decisionNote: string }) => decideApproval(companyId, approval, "request-revision", decisionNote));
export const useCommentOnApproval = (companyId: string) => useCompanyMutation(companyId, ({ approvalId, body }: { approvalId: string; body: string }) => commentOnApproval(companyId, approvalId, body));

/** There is deliberately no `useResubmitApproval`: resubmission is the requester's, and the requester is an agent. */
