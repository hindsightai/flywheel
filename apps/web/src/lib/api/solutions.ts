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
/**
 * Pick a solution.
 *
 * It names no organization. The catalog is a page of its own and an install has one organization, so the
 * server finds it or makes it. Threading an id from the screen meant the button did nothing at all when there
 * was no organization: the request went to `/companies//solutions/...`, came back 404, and nobody was told.
 */
export function useStartSolution() {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ key, input }: { key: string; input: SolutionInstantiateInput }) =>
      apiFetch(`/solutions/${encodeURIComponent(key)}/start`, { method: "POST", body: input, schema: SolutionInstantiated }),
    // One call writes an organization, a team, a function, agents, routines and work items, so everything is stale.
    onSuccess: () => client.clear(),
    onError: (err) => toastError(err),
  });
}
