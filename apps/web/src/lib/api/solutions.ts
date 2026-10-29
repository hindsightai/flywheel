"use client";

import { useQuery } from "@tanstack/react-query";
import { Solution, SolutionSummaryList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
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
