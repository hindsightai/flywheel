"use client";

import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { KeyResult, KeyResultList, type KeyResultPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function patchKeyResult(companyId: string, keyResultId: string, patch: KeyResultPatch): Promise<KeyResult> {
  return apiFetch(`/companies/${companyId}/key-results/${keyResultId}`, { method: "PATCH", body: patch, schema: KeyResult });
}

export async function fetchGoalKeyResults(companyId: string, goalId: string, signal?: AbortSignal): Promise<KeyResult[]> {
  return (await apiFetch(`/companies/${companyId}/goals/${goalId}/key-results`, { schema: KeyResultList, ...(signal ? { signal } : {}) })).items;
}

/**
 * P10b: every number on an objective tree, in full, keyed by the goal it hangs off.
 *
 * The tree route carries a *summary* per node — enough for a row, without the basis the board's chip reveals or the
 * measurement behind the *unmeasured* mark — so the board reads the leaves it found in the tree one goal at a time.
 * A tree is four sub-objectives wide and three deep at most, and the leaves are the only ones asked for.
 */
export function useTreeKeyResults(companyId: string, goalIds: readonly string[]) {
  const results = useQueries({
    queries: goalIds.map((goalId) => ({
      queryKey: queryKeys.goalKeyResults(companyId, goalId),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchGoalKeyResults(companyId, goalId, signal),
    })),
  });
  const byGoal = new Map<string, KeyResult[]>();
  goalIds.forEach((goalId, index) => {
    const rows = results[index]?.data;
    if (rows) byGoal.set(goalId, rows);
  });
  return { byGoal, isPending: results.some((result) => result.isPending) };
}

/** The Boss edits a number or a date on the OKR board. The board is the Chief's state; the goal pages read the same row under the goals prefix. */
export function usePatchKeyResult(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ keyResultId, patch }: { keyResultId: string; patch: KeyResultPatch }) => patchKeyResult(companyId, keyResultId, patch),
    // Awaited, so the stepper stays disabled until the board shows the new target; a quick second click then steps
    // from the number on screen, not from a stale one.
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.chief(companyId) }), queryClient.invalidateQueries({ queryKey: queryKeys.goals(companyId) })]).then(() => undefined),
    onError: (err) => toastError(err),
  });
}
