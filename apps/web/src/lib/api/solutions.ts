"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { InstallPreview, Solution, SolutionInstantiated, SolutionSummaryList, type SolutionInstantiateInput } from "@hindsightai/shared";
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
    queryFn: ({ signal }) => apiFetch(`/solutions/${encodeURIComponent(key!)}`, { schema: Solution, signal }),
    enabled: key !== null && key !== "",
    staleTime: Infinity,
  });
}

/** Several solutions by key, one query each, with the same cache as `useSolution`. */
export function useSolutionsByKey(keys: readonly string[]) {
  return useQueries({
    queries: keys.map((key) => ({
      queryKey: queryKeys.solution(key),
      queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(`/solutions/${encodeURIComponent(key!)}`, { schema: Solution, signal }),
      staleTime: Infinity,
    })),
  });
}

/**
 * Pick one solution. One call hires the team, installs the skills and raises the first tasks.
 *
 * The server refuses a second pick of the same solution with 409 and a sentence naming the function that
 * already runs. Nothing here rewrites that sentence: `useErrorToast` shows the server's own words.
 */
/**
 * Pick a solution into one organization.
 *
 * The catalog page carries the organization in its path, and the screen passes that organization's id here.
 * The pick once went to `POST /solutions/{key}/start`, which names no organization and builds into the first
 * one the install has. With two organizations, a team built from the second one's catalog landed in the first.
 */
export interface PreviewInput {
  releaseId: string;
  companyId?: string;
  teamId?: string;
  selection: { choices: Record<string, string>; components: Record<string, boolean> };
  targets: Record<string, string>;
}

export function usePackagePreview(input: PreviewInput) {
  return useQuery({
    queryKey: ["catalog-package-preview", input],
    queryFn: ({ signal }) => apiFetch("/solutions/preview", { method: "POST", body: input, signal, schema: InstallPreview }),
    enabled: Boolean(input.releaseId),
    retry: false,
  });
}

export function useStartSolution() {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ organizationId, key, input, plan }: { organizationId: string; key: string; input: SolutionInstantiateInput; plan?: PreviewInput & {previewDigest: string; requestKey: string} }) =>
      plan ? apiFetch("/solutions/apply", { method: "POST", body: { ...plan, input }, schema: SolutionInstantiated }) :
      apiFetch(`/companies/${organizationId}/solutions/${encodeURIComponent(key)}/instantiate`, { method: "POST", body: input, schema: SolutionInstantiated }),
    // One call writes an organization, a team, a function, agents, routines and tasks, so everything is stale.
    onSuccess: () => { void client.invalidateQueries({ refetchType: "none" }); },
    onError: (err) => toastError(err),
  });
}
