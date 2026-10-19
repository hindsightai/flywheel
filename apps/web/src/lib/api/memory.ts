import { useQuery } from "@tanstack/react-query";
import { AgentMemory, CompanyMemory } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchCompanyMemory(companyId: string): Promise<CompanyMemory> {
  return apiFetch(`/companies/${companyId}/memory`, { schema: CompanyMemory });
}

export function fetchAgentMemory(companyId: string, agentId: string): Promise<AgentMemory> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/memory`, { schema: AgentMemory });
}

/** Live bank stats for the settings Memory card; refreshed on the same cadence as health. */
export function useCompanyMemory(companyId: string) {
  return useQuery({ queryKey: queryKeys.companyMemory(companyId), queryFn: () => fetchCompanyMemory(companyId), refetchInterval: 30_000 });
}

export function useAgentMemory(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agentMemory(companyId, agentId), queryFn: () => fetchAgentMemory(companyId, agentId) });
}
