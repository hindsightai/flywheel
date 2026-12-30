import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Agent, AgentHired, AgentList, EnvironmentTest, RunList, WakeupResult, type AgentHireInput, type AgentPatch } from "@hindsightai/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { resetHarnessAccount } from "@/lib/harness-cache";
import { queryKeys } from "./keys";
import { pollWhileClosed } from "@/lib/live/stream-state";

export async function fetchAgents(companyId: string, signal?: AbortSignal): Promise<Agent[]> {
  return (await apiFetch(`/companies/${companyId}/agents`, { schema: AgentList, signal })).items;
}

export function fetchAgent(companyId: string, agentId: string, signal?: AbortSignal): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}`, { schema: Agent, signal });
}

/** The 201 carries the agent's standing key once; API clients (P1's CLI) keep it, the web app discards it. */
export function hireAgent(companyId: string, input: AgentHireInput): Promise<AgentHired> {
  return apiFetch(`/companies/${companyId}/agents`, { method: "POST", body: input, schema: AgentHired });
}

export function patchAgent(companyId: string, agentId: string, patch: AgentPatch): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}`, { method: "PATCH", body: patch, schema: Agent });
}

export function retireAgent(companyId: string, agentId: string): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/retire`, { method: "POST", schema: Agent });
}

// ---- P2: runtime controls ----

export function wakeAgent(companyId: string, agentId: string): Promise<WakeupResult> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/wakeup`, { method: "POST", body: {}, schema: WakeupResult });
}
export const pauseAgent = (companyId: string, agentId: string): Promise<Agent> => apiFetch(`/companies/${companyId}/agents/${agentId}/pause`, { method: "POST", schema: Agent });
export const resumeAgent = (companyId: string, agentId: string): Promise<Agent> => apiFetch(`/companies/${companyId}/agents/${agentId}/resume`, { method: "POST", schema: Agent });
export const clearAgentError = (companyId: string, agentId: string): Promise<Agent> => apiFetch(`/companies/${companyId}/agents/${agentId}/clear-error`, { method: "POST", schema: Agent });
export const testAgentEnvironment = (companyId: string, agentId: string): Promise<EnvironmentTest> => apiFetch(`/companies/${companyId}/agents/${agentId}/test-environment`, { method: "POST", schema: EnvironmentTest });
export function fetchAgentRuns(companyId: string, agentId: string, cursor?: string, signal?: AbortSignal): Promise<RunList> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/runs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { schema: RunList, ...(signal ? { signal } : {}) });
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
    onSuccess: (updated, patch) => {
      if (patch.harness || patch.environmentId !== undefined) void resetHarnessAccount(queryClient, companyId, agentId);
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

/** One hook per control; each puts the returned Agent into the cache and invalidates the company. */
function useAgentControl(companyId: string, agentId: string, fn: (companyId: string, agentId: string) => Promise<Agent>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => fn(companyId, agentId),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.agent(companyId, agentId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
export const usePauseAgent = (companyId: string, agentId: string) => useAgentControl(companyId, agentId, pauseAgent);
export const useResumeAgent = (companyId: string, agentId: string) => useAgentControl(companyId, agentId, resumeAgent);
export const useClearAgentError = (companyId: string, agentId: string) => useAgentControl(companyId, agentId, clearAgentError);
export function useWakeAgent(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({ mutationFn: () => wakeAgent(companyId, agentId), onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }), onError: (err) => toastError(err) });
}
export function useTestAgentEnvironment(companyId: string, agentId: string) {
  const toastError = useErrorToast();
  return useMutation({ mutationFn: () => testAgentEnvironment(companyId, agentId), onError: (err) => toastError(err) });
}
export function useAgentRuns(companyId: string, agentId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.agentRuns(companyId, agentId),
    queryFn: ({ pageParam, signal }) => fetchAgentRuns(companyId, agentId, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: () => pollWhileClosed(5000),
  });
}
