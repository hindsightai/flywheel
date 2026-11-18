"use client";

import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { LearnedCorrection, LearnedList, TeamPage, type LearnedCorrectionCreate } from "@hindsight-os/shared";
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

/** PRD 4.15.4: the person retires a team page. The list of the function reads again, so the page leaves it. */
export function useRetireTeamPage(companyId: string, functionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pageId: string) => apiFetch(`/companies/${companyId}/pages/${pageId}/retire`, { method: "POST", body: {}, schema: TeamPage }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.learned(companyId, functionId) }),
  });
}
