"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AgentActionList, Timeline, TimelineEntry, type AgentAction, type AgentActionResultFilter } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * What agents did, paged.
 *
 * The cursor is a timestamp rather than an offset, so a new action arriving between pages cannot shift the
 * one being read — which with an offset shows the same row twice and hides another.
 */
/** The filters the Agent actions tab sends. `from` is inclusive and `to` is exclusive, both instants. */
export interface AgentActionFilters {
  result: AgentActionResultFilter;
  agentId?: string | undefined;
  taskId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

function agentActionsPath(companyId: string, filters: AgentActionFilters, limit: number, cursor: string | null): string {
  const query = new URLSearchParams({ result: filters.result });
  for (const key of ["agentId", "taskId", "from", "to"] as const) {
    const value = filters[key];
    if (value) query.set(key, value);
  }
  query.set("limit", String(limit));
  if (cursor) query.set("cursor", cursor);
  return `/companies/${companyId}/audit/agent-actions?${query}`;
}

export function useAgentActions(companyId: string, filters: AgentActionFilters) {
  return useInfiniteQuery({
    queryKey: queryKeys.agentActions(companyId, filters),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => apiFetch(agentActionsPath(companyId, filters, 50, pageParam), { schema: AgentActionList, signal }),
    getNextPageParam: (page) => page.nextCursor,
  });
}

/** Every row the filters match, up to `cap`, for the CSV. The page builds the file, because the sentences live in the web's messages. */
export async function fetchAllAgentActions(companyId: string, filters: AgentActionFilters, cap = 10_000): Promise<AgentAction[]> {
  const items: AgentAction[] = [];
  let cursor: string | null = null;
  do {
    const page: AgentActionList = await apiFetch(agentActionsPath(companyId, filters, 200, cursor), { schema: AgentActionList });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && items.length < cap);
  return items.slice(0, cap);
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
