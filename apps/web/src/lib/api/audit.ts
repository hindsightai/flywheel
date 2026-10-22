"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AgentActionList, Timeline, TimelineEntry, type AgentActionResultFilter } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * What agents did, paged.
 *
 * The cursor is a timestamp rather than an offset, so a new action arriving between pages cannot shift the
 * one being read — which with an offset shows the same row twice and hides another.
 */
export function useAgentActions(companyId: string, result: AgentActionResultFilter) {
  return useInfiniteQuery({
    queryKey: queryKeys.agentActions(companyId, result),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      apiFetch(`/companies/${companyId}/audit/agent-actions?result=${result}&limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`, { schema: AgentActionList, signal }),
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function useTimeline(companyId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.timeline(companyId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      apiFetch(`/companies/${companyId}/timeline?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`, { schema: Timeline, signal }),
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function useWriteNote(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: string) => apiFetch(`/companies/${companyId}/timeline/notes`, { method: "POST", body: { body }, schema: TimelineEntry }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.timeline(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** The CSV is a download, not a fetch: the browser saves it and the page does not hold 10,000 rows twice. */
export function agentActionsCsvHref(companyId: string): string {
  return `/api/v1/companies/${companyId}/audit/agent-actions.csv`;
}
