import { useQuery } from "@tanstack/react-query";
import { Overview } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchOverview(companyId: string, signal?: AbortSignal): Promise<Overview> {
  return apiFetch(`/companies/${companyId}/overview`, { schema: Overview, ...(signal ? { signal } : {}) });
}

/** What waits on the person across the organization, and one row per team. */
export function useOverview(companyId: string) {
  return useQuery({ queryKey: queryKeys.overview(companyId), queryFn: ({ signal }) => fetchOverview(companyId, signal) });
}
