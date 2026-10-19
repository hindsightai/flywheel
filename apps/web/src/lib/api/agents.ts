import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Agent, AgentList, type AgentHireInput, type AgentPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchAgents(companyId: string, signal?: AbortSignal): Promise<Agent[]> {
  return (await apiFetch(`/companies/${companyId}/agents`, { schema: AgentList, signal })).items;
}

export function fetchAgent(companyId: string, agentId: string, signal?: AbortSignal): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}`, { schema: Agent, signal });
}

export function hireAgent(companyId: string, input: AgentHireInput): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents`, { method: "POST", body: input, schema: Agent });
}

export function patchAgent(companyId: string, agentId: string, patch: AgentPatch): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}`, { method: "PATCH", body: patch, schema: Agent });
}

export function retireAgent(companyId: string, agentId: string): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/retire`, { method: "POST", schema: Agent });
}

export function useAgents(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.agents(companyId), queryFn: ({ signal }) => fetchAgents(companyId, signal), enabled: options.enabled ?? true });
}

export function useAgent(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agent(companyId, agentId), queryFn: ({ signal }) => fetchAgent(companyId, agentId, signal) });
}

export function useHireAgent(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: AgentHireInput) => hireAgent(companyId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePatchAgent(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: AgentPatch) => patchAgent(companyId, agentId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.agent(companyId, agentId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useRetireAgent(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => retireAgent(companyId, agentId),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.agent(companyId, agentId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
