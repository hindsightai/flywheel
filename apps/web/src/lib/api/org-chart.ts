import { useQuery } from "@tanstack/react-query";
import { OrgChart } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchOrgChart(companyId: string, signal?: AbortSignal): Promise<OrgChart> {
  return apiFetch(`/companies/${companyId}/org-chart`, { schema: OrgChart, signal });
}

export function useOrgChart(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.orgChart(companyId), queryFn: ({ signal }) => fetchOrgChart(companyId, signal), enabled: options.enabled ?? true });
}
