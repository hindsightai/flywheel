"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Solution, SolutionInstantiated, SolutionSummaryList, type SolutionInstantiateInput } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** The solutions a person can pick. */
export function useSolutions() {
  return useQuery({ queryKey: queryKeys.solutions(), queryFn: ({ signal }) => apiFetch("/solutions", { schema: SolutionSummaryList, signal }) });
}

/**
 * One solution, with all thirteen parts.
 *
 * A function carries the key of the solution it came from, and four of the thirteen parts have no table yet.
 * The numbers a function reports are one of them, so a screen that wants to name them reads the solution.
 * The answer never changes, so it is cached for the session.
 */
export function useSolution(key: string | null) {
  return useQuery({
    queryKey: queryKeys.solution(key ?? ""),
    queryFn: ({ signal }) => apiFetch(`/solutions/${key}`, { schema: Solution, signal }),
    enabled: key !== null && key !== "",
    staleTime: Infinity,
  });
}

/**
 * Pick one solution. One call hires the team, installs the skills and raises the first work items.
 *
 * The server refuses a second pick of the same solution with 409 and a sentence naming the function that
 * already runs. Nothing here rewrites that sentence: `useErrorToast` shows the server's own words.
 */
export function useInstantiateSolution(companyId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ key, input }: { key: string; input: SolutionInstantiateInput }) =>
      apiFetch(`/companies/${companyId}/solutions/${encodeURIComponent(key)}/instantiate`, { method: "POST", body: input, schema: SolutionInstantiated }),
    onSuccess: () => {
      // One call writes a team, a function, agents, routines and work items, so every list that reads them is stale.
      void client.invalidateQueries({ queryKey: queryKeys.teams(companyId) });
      void client.invalidateQueries({ queryKey: queryKeys.businessFunctions(companyId) });
      void client.invalidateQueries({ queryKey: queryKeys.waiting(companyId) });
      void client.invalidateQueries({ queryKey: queryKeys.agents(companyId) });
      void client.invalidateQueries({ queryKey: queryKeys.routines(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
