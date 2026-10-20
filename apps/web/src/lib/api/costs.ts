import { useQuery } from "@tanstack/react-query";
import { CostBreakdown, CostSummary, TaskCost, type CostBreakdownBy } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** Inclusive from, exclusive to. Both omitted means the server's default: this UTC month to date. */
export interface CostRange {
  from?: string | undefined;
  to?: string | undefined;
}

function rangeQuery(range: CostRange | undefined, first: string[] = []): string {
  const parts = [...first];
  if (range?.from) parts.push(`from=${encodeURIComponent(range.from)}`);
  if (range?.to) parts.push(`to=${encodeURIComponent(range.to)}`);
  return parts.length === 0 ? "" : `?${parts.join("&")}`;
}

export function fetchCostSummary(companyId: string, range?: CostRange | undefined, signal?: AbortSignal): Promise<CostSummary> {
  return apiFetch(`/companies/${companyId}/costs/summary${rangeQuery(range)}`, { schema: CostSummary, ...(signal ? { signal } : {}) });
}

export function fetchCostBreakdown(companyId: string, by: CostBreakdownBy, range?: CostRange | undefined, signal?: AbortSignal): Promise<CostBreakdown> {
  return apiFetch(`/companies/${companyId}/costs/breakdown${rangeQuery(range, [`by=${by}`])}`, { schema: CostBreakdown, ...(signal ? { signal } : {}) });
}

export function fetchTaskCost(companyId: string, taskId: string, signal?: AbortSignal): Promise<TaskCost> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/cost`, { schema: TaskCost, ...(signal ? { signal } : {}) });
}

export function useCostSummary(companyId: string, range?: CostRange | undefined) {
  return useQuery({ queryKey: queryKeys.costSummary(companyId, range ?? null), queryFn: ({ signal }) => fetchCostSummary(companyId, range, signal) });
}

export function useCostBreakdown(companyId: string, by: CostBreakdownBy, range?: CostRange | undefined) {
  return useQuery({ queryKey: queryKeys.costBreakdown(companyId, by, range ?? null), queryFn: ({ signal }) => fetchCostBreakdown(companyId, by, range, signal) });
}

/** What the task and its subtasks have cost. The pane hides the line rather than showing a zero it cannot stand behind. */
export function useTaskCost(companyId: string, taskId: string) {
  return useQuery({ queryKey: queryKeys.taskCost(companyId, taskId), queryFn: ({ signal }) => fetchTaskCost(companyId, taskId, signal) });
}
