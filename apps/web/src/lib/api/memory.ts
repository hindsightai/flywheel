import { useQuery } from "@tanstack/react-query";
import { AgentMemory, CompanyMemory } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { HEALTH_POLL_MS } from "./health";
import { queryKeys } from "./keys";

export function fetchCompanyMemory(companyId: string, signal?: AbortSignal): Promise<CompanyMemory> {
  return apiFetch(`/companies/${companyId}/memory`, { schema: CompanyMemory, signal });
}

export function fetchAgentMemory(companyId: string, agentId: string, signal?: AbortSignal): Promise<AgentMemory> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/memory`, { schema: AgentMemory, signal });
}

/** Live bank stats for the settings Memory card; refreshed on the same cadence as health. */
export function useCompanyMemory(companyId: string) {
  return useQuery({ queryKey: queryKeys.companyMemory(companyId), queryFn: ({ signal }) => fetchCompanyMemory(companyId, signal), refetchInterval: HEALTH_POLL_MS });
}

export function useAgentMemory(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agentMemory(companyId, agentId), queryFn: ({ signal }) => fetchAgentMemory(companyId, agentId, signal) });
}
