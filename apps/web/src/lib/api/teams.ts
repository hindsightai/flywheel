"use client";

import { useQuery } from "@tanstack/react-query";
import { BusinessFunctionList, TeamList, WaitingQueue } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** The company's teams, with who leads each and who is in it. */
export function useTeams(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.teams(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/teams`, { schema: TeamList, signal }), enabled: options.enabled ?? true });
}

/**
 * Every business function in the company, with its traits, its types and its promise.
 *
 * One read for the whole company rather than one per team. The rail draws every team at once, so a read per
 * team would be a request per row before the first screen appears.
 */
export function useBusinessFunctions(companyId: string) {
  return useQuery({
    queryKey: queryKeys.businessFunctions(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions`, { schema: BusinessFunctionList, signal }),
  });
}

/**
 * Waiting on a person: every work item a person owes, grouped by the function that owns it.
 *
 * Another agent owns the route and the shape. The screen reads `groups`, filters by person and then by
 * function, and never computes its own union of the sources.
 */
export function useWaiting(companyId: string) {
  return useQuery({
    queryKey: queryKeys.waiting(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/waiting`, { schema: WaitingQueue, signal }),
    // The rail mounts before the route's company resolves. No id, no request.
    enabled: companyId !== "",
  });
}
