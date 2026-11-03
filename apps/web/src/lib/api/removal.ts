"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RemovalPreview } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** What the delete removes. A function and a team use the same dialog, so the kind picks the route. */
export type RemovalKind = "function" | "team";

const pathOf = (companyId: string, kind: RemovalKind, id: string): string => (kind === "function" ? `/companies/${companyId}/business-functions/${id}` : `/companies/${companyId}/teams/${id}`);

const keyOf = (companyId: string, kind: RemovalKind, id: string) => (kind === "function" ? queryKeys.functionRemoval(companyId, id) : queryKeys.teamRemoval(companyId, id));

/**
 * The counts of a delete. The server writes nothing for this read.
 *
 * The dialog reads it only while it is open, and each time it opens, because the work changes between two looks.
 */
export function useRemovalPreview(companyId: string, kind: RemovalKind, id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: keyOf(companyId, kind, id),
    queryFn: ({ signal }) => apiFetch(`${pathOf(companyId, kind, id)}/removal`, { schema: RemovalPreview, signal }),
    enabled: (options.enabled ?? true) && companyId !== "" && id !== "",
    staleTime: 0,
  });
}

/**
 * The delete. The server answers 204.
 *
 * The dialog shows a failure in place, so this hook does not show a toast. A 409 says a run is still stopping, and a
 * 502 says the bank failed. In both cases the function or team stays, and the person can delete again.
 *
 * On success the hook drops the counts of the deleted thing, then refreshes the organization. The teams, the
 * functions, the tasks, the routines and the Waiting on you list all sit under it.
 */
export function useDeleteRemoval(companyId: string, kind: RemovalKind) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(pathOf(companyId, kind, id), { method: "DELETE" }),
    onSuccess: (_result, id) => {
      queryClient.removeQueries({ queryKey: keyOf(companyId, kind, id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
  });
}

export const useFunctionRemoval = (companyId: string, functionId: string, options: { enabled?: boolean } = {}) => useRemovalPreview(companyId, "function", functionId, options);
export const useTeamRemoval = (companyId: string, teamId: string, options: { enabled?: boolean } = {}) => useRemovalPreview(companyId, "team", teamId, options);
export const useDeleteFunction = (companyId: string) => useDeleteRemoval(companyId, "function");
export const useDeleteTeam = (companyId: string) => useDeleteRemoval(companyId, "team");
