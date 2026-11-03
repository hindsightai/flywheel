"use client";

import { useQuery } from "@tanstack/react-query";
import { ImprovementList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * Part 1: ways to do better. The open setup tasks that hold nothing: a recommended tool, a tool the lead raised,
 * or an ask that does not block. None of them counts in "Waiting on you".
 *
 * With a function, the list is that function's. Without one, it is the organization's.
 */
export function useImprovements(companyId: string, functionId: string | null = null) {
  return useQuery({
    queryKey: functionId ? queryKeys.functionImprovements(companyId, functionId) : queryKeys.improvements(companyId),
    queryFn: ({ signal }) =>
      apiFetch(functionId ? `/companies/${companyId}/business-functions/${functionId}/improvements` : `/companies/${companyId}/improvements`, { schema: ImprovementList, signal }),
    // The rail mounts before the route's organization resolves. No id, no request.
    enabled: companyId !== "",
  });
}
