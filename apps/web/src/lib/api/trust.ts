import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentTrust, PromotionList, type AgentTrustPatch, type Promotion } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function fetchAgentTrust(companyId: string, agentId: string, signal?: AbortSignal): Promise<AgentTrust> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/trust`, { schema: AgentTrust, ...(signal ? { signal } : {}) });
}

export function patchAgentTrust(companyId: string, agentId: string, patch: AgentTrustPatch): Promise<AgentTrust> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/trust`, { method: "PATCH", body: patch, schema: AgentTrust });
}

export async function fetchPromotions(companyId: string, signal?: AbortSignal): Promise<Promotion[]> {
  return (await apiFetch(`/companies/${companyId}/promotions`, { schema: PromotionList, ...(signal ? { signal } : {}) })).items;
}

/** The stored choice and the claims that follow from it: the section shows both, and the operator sets only the first. */
export function useAgentTrust(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agentTrust(companyId, agentId), queryFn: ({ signal }) => fetchAgentTrust(companyId, agentId, signal) });
}

export function usePatchAgentTrust(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: AgentTrustPatch) => patchAgentTrust(companyId, agentId, patch),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** Everything written under review that is still waiting for Publish or Keep hidden. The inbox is where it is answered. */
export function usePromotions(companyId: string) {
  return useQuery({ queryKey: queryKeys.promotions(companyId), queryFn: ({ signal }) => fetchPromotions(companyId, signal) });
}

export interface PromotionDecision {
  id: string;
  kind: Promotion["kind"];
  action: "publish" | "keep_hidden";
}

export function decidePromotion(companyId: string, decision: PromotionDecision): Promise<void> {
  return apiFetch(`/companies/${companyId}/promotions/${decision.id}/decide`, { method: "POST", body: { kind: decision.kind, action: decision.action } });
}

/** Publish or Keep hidden, asked once: a Keep-hidden answer is remembered, so the row does not come back. */
export function useDecidePromotion(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (decision: PromotionDecision) => decidePromotion(companyId, decision),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}
