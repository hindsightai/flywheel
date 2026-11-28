import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentTrust, type AgentTrustPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function fetchAgentTrust(companyId: string, agentId: string, signal?: AbortSignal): Promise<AgentTrust> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/trust`, { schema: AgentTrust, ...(signal ? { signal } : {}) });
}

export function patchAgentTrust(companyId: string, agentId: string, patch: AgentTrustPatch): Promise<AgentTrust> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/trust`, { method: "PATCH", body: patch, schema: AgentTrust });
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
