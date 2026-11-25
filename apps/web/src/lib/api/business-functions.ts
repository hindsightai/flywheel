"use client";

import { useQuery } from "@tanstack/react-query";
import { BusinessFunctionPlan, CommitmentSlotDay, DecisionList, FunctionProgress, FunctionRecords } from "@hindsight-os/shared";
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
export const progressQuery = (companyId: string, functionId: string | null) => ({
  queryKey: queryKeys.progress(companyId, functionId ?? ""),
  queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/progress`, { schema: FunctionProgress, signal }),
  enabled: companyId !== "" && functionId !== null && functionId !== "",
});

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

/**
 * Plan 2026-11-24, Task G3: the records of one function. The Plan page shows them under the plan: the active goals,
 * the agents with their stages, the routines, the running tests and the open hypotheses.
 */
export function useFunctionRecords(companyId: string, functionId: string | null) {
  return useQuery({
    queryKey: queryKeys.records(companyId, functionId ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/records`, { schema: FunctionRecords, signal }),
    enabled: companyId !== "" && functionId !== null && functionId !== "",
  });
}
