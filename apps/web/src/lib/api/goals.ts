import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Goal, GoalDetail, GoalList, GoalTree, type GoalCreateInput, type GoalPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchGoals(companyId: string, signal?: AbortSignal): Promise<Goal[]> {
  return (await apiFetch(`/companies/${companyId}/goals`, { schema: GoalList, ...(signal ? { signal } : {}) })).items;
}

export function fetchGoalTree(companyId: string, signal?: AbortSignal): Promise<GoalTree> {
  return apiFetch(`/companies/${companyId}/goals/tree`, { schema: GoalTree, ...(signal ? { signal } : {}) });
}

export function fetchGoal(companyId: string, goalId: string, signal?: AbortSignal): Promise<GoalDetail> {
  return apiFetch(`/companies/${companyId}/goals/${goalId}`, { schema: GoalDetail, ...(signal ? { signal } : {}) });
}

export function fetchGoalBySlug(companyId: string, slug: string, signal?: AbortSignal): Promise<GoalDetail> {
  return apiFetch(`/companies/${companyId}/goals/by-slug/${encodeURIComponent(slug)}`, { schema: GoalDetail, ...(signal ? { signal } : {}) });
}

export function createGoal(companyId: string, input: GoalCreateInput): Promise<Goal> {
  return apiFetch(`/companies/${companyId}/goals`, { method: "POST", body: input, schema: Goal });
}

export function patchGoal(companyId: string, goalId: string, patch: GoalPatch): Promise<Goal> {
  return apiFetch(`/companies/${companyId}/goals/${goalId}`, { method: "PATCH", body: patch, schema: Goal });
}

export function useGoals(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.goals(companyId), queryFn: ({ signal }) => fetchGoals(companyId, signal), enabled: options.enabled ?? true });
}

export function useGoalTree(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.goalTree(companyId), queryFn: ({ signal }) => fetchGoalTree(companyId, signal), enabled: options.enabled ?? true });
}

export function useGoal(companyId: string, goalId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.goal(companyId, goalId), queryFn: ({ signal }) => fetchGoal(companyId, goalId, signal), enabled: options.enabled ?? true });
}

export function useGoalBySlug(companyId: string, slug: string) {
  return useQuery({ queryKey: queryKeys.goalBySlug(companyId, slug), queryFn: ({ signal }) => fetchGoalBySlug(companyId, slug, signal) });
}

export function useCreateGoal(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: GoalCreateInput) => createGoal(companyId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** The goal page holds a GoalDetail (by slug); the patch returns a Goal, merged over it so the tasks grouping survives. */
export function usePatchGoal(companyId: string, goalId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: GoalPatch) => patchGoal(companyId, goalId, patch),
    onSuccess: (updated) => {
      const merge = (prev: GoalDetail | undefined) => (prev ? { ...prev, ...updated } : prev);
      queryClient.setQueryData<GoalDetail>(queryKeys.goal(companyId, goalId), merge);
      queryClient.setQueryData<GoalDetail>(queryKeys.goalBySlug(companyId, updated.slug), merge);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
