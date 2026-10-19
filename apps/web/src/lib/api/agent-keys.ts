import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentApiKeyIssued, AgentApiKeyList, type AgentApiKey } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchAgentKeys(companyId: string, agentId: string, signal?: AbortSignal): Promise<AgentApiKey[]> {
  return (await apiFetch(`/companies/${companyId}/agents/${agentId}/api-keys`, { schema: AgentApiKeyList, ...(signal ? { signal } : {}) })).items;
}
export function issueAgentKey(companyId: string, agentId: string, name: string): Promise<AgentApiKeyIssued> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/api-keys`, { method: "POST", body: { name }, schema: AgentApiKeyIssued });
}
export function revokeAgentKey(companyId: string, agentId: string, keyId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/api-keys/${keyId}`, { method: "DELETE" });
}
export function useAgentKeys(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agentKeys(companyId, agentId), queryFn: ({ signal }) => fetchAgentKeys(companyId, agentId, signal) });
}
export function useIssueAgentKey(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({ mutationFn: (name: string) => issueAgentKey(companyId, agentId, name), onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.agentKeys(companyId, agentId) }), onError: (err) => toastError(err) });
}
export function useRevokeAgentKey(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({ mutationFn: (keyId: string) => revokeAgentKey(companyId, agentId, keyId), onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.agentKeys(companyId, agentId) }), onError: (err) => toastError(err) });
}
