"use client";

import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { DashboardLayout, FunctionDashboardLifecycle, BusinessFunctionPlan, CommitmentSlotDay, DecisionList, FunctionProgress } from "@hindsightai/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * Today's clock slots of one function, in the timezone its promise names, with the record since the first slot.
 *
 * The server picks the day, so a person in another zone reads the function's own day.
 */
export function useSlots(companyId: string, functionId: string) {
  return useQuery({
    queryKey: queryKeys.slots(companyId, functionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/slots`, { schema: CommitmentSlotDay, signal }),
    enabled: companyId !== "" && functionId !== "",
  });
}

/**
 * Task 4.4: one function's numbers per day over the last 30 days, and the changes made to the team in that window.
 *
 * The server picks the window, so the page and an agent read the same days.
 */
/** The query of one function's progress, alone, so the team dashboard reads one per function with `useQueries`. */
export const progressQuery = (companyId: string, functionId: string | null, filters?: { workProductId?: string | undefined; metricKey?: string; currency?: string | undefined; campaign?: string | undefined; from?: string; to?: string }) => {
  const params = new URLSearchParams();
  if (filters?.workProductId) params.set("workProductId", filters.workProductId);
  if (filters?.metricKey) params.set("metricKey", filters.metricKey);
  if (filters?.currency) params.set("currency", filters.currency);
  if (filters?.campaign) params.set("campaign", filters.campaign);
  if (filters?.from) params.set("from", filters.from);
  if (filters?.to) params.set("to", filters.to);
  const search = params.toString();
  const key = queryKeys.progress(companyId, functionId ?? "");
  return {
    queryKey: search ? [...key, search] : key,
    queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/progress${search ? `?${search}` : ""}`, { schema: FunctionProgress, signal }),
    enabled: companyId !== "" && functionId !== null && functionId !== "",
  };
};

export function useProgress(companyId: string, functionId: string | null) {
  return useQuery(progressQuery(companyId, functionId));
}

/** PRD 4.11: the decisions of one function from its results, each with the north star before and after it. */
export const decisionsQuery = (companyId: string, functionId: string) => ({
  queryKey: queryKeys.decisions(companyId, functionId),
  queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/decisions`, { schema: DecisionList, signal }),
  enabled: companyId !== "" && functionId !== "",
});

/**
 * Task 9.5: the plan of one function, whether the person accepted it, and the newest request to accept it.
 *
 * The document is null until the lead writes the first revision. Its history and its restore are the document's own.
 */
export function usePlan(companyId: string, functionId: string | null) {
  return useQuery({
    queryKey: queryKeys.plan(companyId, functionId ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/plan`, { schema: BusinessFunctionPlan, signal }),
    enabled: companyId !== "" && functionId !== null && functionId !== "",
  });
}

function lifecycleQuery(companyId: string, functionId?: string) {
  return queryOptions<FunctionDashboardLifecycle>({
    queryKey: queryKeys.dashboardLifecycle(companyId, functionId),
    refetchInterval: query => query.state.data?.delivery ? 5000 : false,
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/dashboard-lifecycle`, { schema: FunctionDashboardLifecycle, signal }),
    enabled: Boolean(companyId && functionId),
  });
}

export function useDashboardLifecycle(companyId: string, functionId?: string) {
  return useQuery(lifecycleQuery(companyId, functionId));
}

export function useActiveDeliveries(companyId: string, functionIds: string[]) {
  return useQueries({ queries: functionIds.map(id => lifecycleQuery(companyId, id)) })
    .flatMap(q => q.data?.delivery ? [q.data.delivery] : []);
}

export function useDashboardLayout(companyId: string, functionId?: string) {
  return useQuery({
    queryKey: [...queryKeys.company(companyId), "dashboard-layout", functionId],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/dashboard-layout`, { schema: DashboardLayout, signal }),
    enabled: Boolean(companyId && functionId),
  });
}
