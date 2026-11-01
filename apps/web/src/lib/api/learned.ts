"use client";

import { useMutation, useQueries } from "@tanstack/react-query";
import { LearnedCorrection, LearnedList, type LearnedCorrectionCreate } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * Task 5.6: what each function's team learned. One list per function, so the team page reads them with `useQueries`.
 */
export function useLearned(companyId: string, functionIds: readonly string[]) {
  return useQueries({
    queries: functionIds.map((functionId) => ({
      queryKey: queryKeys.learned(companyId, functionId),
      queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/learned`, { schema: LearnedList, signal }),
      enabled: companyId !== "",
    })),
  });
}

/**
 * The person corrects one model. The team learns it on the next refresh, so the list does not change now.
 * The form shows the server's sentence beside the field, so this does not toast.
 */
export function useCorrectLearned(companyId: string) {
  return useMutation({
    mutationFn: (input: LearnedCorrectionCreate) => apiFetch(`/companies/${companyId}/learned/corrections`, { method: "POST", body: input, schema: LearnedCorrection }),
  });
}
