import { useQuery } from "@tanstack/react-query";
import { OrgChart } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchOrgChart(companyId: string): Promise<OrgChart> {
  return apiFetch(`/companies/${companyId}/org-chart`, { schema: OrgChart });
}

export function useOrgChart(companyId: string) {
  return useQuery({ queryKey: queryKeys.orgChart(companyId), queryFn: () => fetchOrgChart(companyId) });
}
