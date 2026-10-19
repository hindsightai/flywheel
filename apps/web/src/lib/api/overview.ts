import { useQuery } from "@tanstack/react-query";
import { Overview } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchOverview(companyId: string, signal?: AbortSignal): Promise<Overview> {
  return apiFetch(`/companies/${companyId}/overview`, { schema: Overview, ...(signal ? { signal } : {}) });
}

export function useOverview(companyId: string) {
  return useQuery({ queryKey: queryKeys.overview(companyId), queryFn: ({ signal }) => fetchOverview(companyId, signal) });
}

/** Tasks that are neither done nor cancelled. */
export function openTaskCount(tasksByStatus: Overview["tasksByStatus"]): number {
  return tasksByStatus.triage + tasksByStatus.backlog + tasksByStatus.todo + tasksByStatus.in_progress + tasksByStatus.in_review + tasksByStatus.blocked;
}
