import { useQuery } from "@tanstack/react-query";
import { Overview, OverviewSeries } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchOverview(companyId: string, signal?: AbortSignal): Promise<Overview> {
  return apiFetch(`/companies/${companyId}/overview`, { schema: Overview, ...(signal ? { signal } : {}) });
}

export function useOverview(companyId: string) {
  return useQuery({ queryKey: queryKeys.overview(companyId), queryFn: ({ signal }) => fetchOverview(companyId, signal) });
}

export function fetchOverviewSeries(companyId: string, days: number, signal?: AbortSignal): Promise<OverviewSeries> {
  return apiFetch(`/companies/${companyId}/overview/series?days=${days}`, { schema: OverviewSeries, ...(signal ? { signal } : {}) });
}

/** P9 W3: the dashboard's three charts, a fortnight by default. */
export function useOverviewSeries(companyId: string, days = 14) {
  return useQuery({ queryKey: queryKeys.overviewSeries(companyId, days), queryFn: ({ signal }) => fetchOverviewSeries(companyId, days, signal) });
}

/** Tasks that are neither done nor cancelled. */
export function openTaskCount(tasksByStatus: Overview["tasksByStatus"]): number {
  return tasksByStatus.triage + tasksByStatus.backlog + tasksByStatus.todo + tasksByStatus.in_progress + tasksByStatus.in_review + tasksByStatus.blocked;
}
