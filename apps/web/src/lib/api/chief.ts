"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Approval, ChiefState, OkrAgreed, TaskComment } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Poll briskly while the Chief is mid-reply so her comment lands when the run ends; slowly otherwise, so a run she
 * starts after the Boss's message is noticed. Right after the Boss acts, her wake is pending and the run row is not
 * there yet, so the invalidation that follows the send sees no live run: `brisk` closes that gap for a few seconds.
 */
const BRISK_POLL_MS = 2_000;
const LIVE_POLL_MS = 5_000;
const IDLE_POLL_MS = 20_000;

export function fetchChiefState(companyId: string, signal?: AbortSignal): Promise<ChiefState> {
  return apiFetch(`/companies/${companyId}/chief`, { schema: ChiefState, ...(signal ? { signal } : {}) });
}

export function sendToChief(companyId: string, body: string): Promise<TaskComment> {
  return apiFetch(`/companies/${companyId}/chief/messages`, { method: "POST", body: { body }, schema: TaskComment });
}

export function agreeOkr(companyId: string): Promise<OkrAgreed> {
  return apiFetch(`/companies/${companyId}/chief/agree`, { method: "POST", body: {}, schema: OkrAgreed });
}

/** The proposal is an ordinary approval and is decided at the approval's own door; the hires are created on approve. */
export function decideProposal(companyId: string, approvalId: string, verb: "approve" | "reject", decisionNote: string, approvedHires?: readonly string[] | undefined): Promise<Approval> {
  return apiFetch(`/companies/${companyId}/approvals/${approvalId}/${verb}`, { method: "POST", body: { decisionNote, ...(approvedHires ? { approvedHires } : {}) }, schema: Approval });
}

/** The home page's one read: the Chief, the stage, the OKR board, the proposal, and the run whose words are streaming. */
export function useChiefState(companyId: string, options: { enabled?: boolean; brisk?: boolean } = {}) {
  const brisk = options.brisk ?? false;
  return useQuery({
    queryKey: queryKeys.chief(companyId),
    queryFn: ({ signal }) => fetchChiefState(companyId, signal),
    enabled: options.enabled ?? true,
    refetchInterval: (query) => (brisk ? BRISK_POLL_MS : query.state.data?.liveRunId ? LIVE_POLL_MS : IDLE_POLL_MS),
  });
}

/** What the Boss types into the composer. It becomes a comment on the conversation task, so the thread refreshes with the Chief's state. */
export function useSendToChief(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: string) => sendToChief(companyId, body),
    onSuccess: (comment) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.chief(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.thread(companyId, comment.taskId) });
    },
    onError: (err) => toastError(err),
  });
}

/** "That's right, Chief": the OKR is agreed and the stage moves on. The goal is now real, so the goals refresh with the Chief. */
export function useAgreeOkr(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => agreeOkr(companyId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.chief(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.goals(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

/** `approvedHires` carries the names still on the board; omitted hires everybody on the proposal. */
export type ProposalDecision = { approvalId: string; decisionNote?: string; approvedHires?: readonly string[] };

/** One invalidation of the company covers the Chief, the approvals, the inbox and its badge, the agents, and the org chart the hires land on. */
function useProposalDecision(companyId: string, verb: "approve" | "reject") {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ approvalId, decisionNote = "", approvedHires }: ProposalDecision) => decideProposal(companyId, approvalId, verb, decisionNote, approvedHires),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export const useApproveProposal = (companyId: string) => useProposalDecision(companyId, "approve");
export const useDeclineProposal = (companyId: string) => useProposalDecision(companyId, "reject");
