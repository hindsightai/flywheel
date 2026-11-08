import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { LiveRuns, Run, RunElsewhereList, RunTaskIds, RunEventList, RunList, RunLogChunk, WakeupResult, WatchdogDecision, type RunStatus, type WatchdogDecisionCreate } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";
import { pollWhileClosed } from "@/lib/live/stream-state";

export interface RunFilters {
  agentId?: string | undefined;
  taskId?: string | undefined;
  status?: RunStatus[] | undefined;
  /** Runs created at or after this instant (ISO). */
  from?: string | undefined;
  /** Runs created before this instant (ISO). */
  to?: string | undefined;
  limit?: number | undefined;
}

export const TAIL_BYTES = 64 * 1024;

export const isLiveStatus = (status: RunStatus): boolean => status === "queued" || status === "running";

export function buildRunListSearch(filters: RunFilters, cursor?: string): string {
  const params = new URLSearchParams();
  if (filters.agentId) params.set("agentId", filters.agentId);
  if (filters.taskId) params.set("taskId", filters.taskId);
  for (const status of filters.status ?? []) params.append("status", status);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.limit) params.set("limit", String(filters.limit));
  if (cursor) params.set("cursor", cursor);
  const search = params.toString();
  return search ? `?${search}` : "";
}

export function fetchRuns(companyId: string, filters: RunFilters, cursor?: string, signal?: AbortSignal): Promise<RunList> {
  return apiFetch(`/companies/${companyId}/runs${buildRunListSearch(filters, cursor)}`, { schema: RunList, ...(signal ? { signal } : {}) });
}
export function fetchLiveRuns(companyId: string, signal?: AbortSignal): Promise<LiveRuns> {
  return apiFetch(`/companies/${companyId}/runs/live`, { schema: LiveRuns, ...(signal ? { signal } : {}) });
}
export function fetchRun(companyId: string, runId: string, signal?: AbortSignal): Promise<Run> {
  return apiFetch(`/companies/${companyId}/runs/${runId}`, { schema: Run, ...(signal ? { signal } : {}) });
}
export function fetchRunEvents(companyId: string, runId: string, after: number, limit: number, signal?: AbortSignal): Promise<RunEventList> {
  return apiFetch(`/companies/${companyId}/runs/${runId}/events?after=${after}&limit=${limit}`, { schema: RunEventList, ...(signal ? { signal } : {}) });
}
export function fetchRunLog(companyId: string, runId: string, offset: number, limitBytes: number, signal?: AbortSignal): Promise<RunLogChunk> {
  return apiFetch(`/companies/${companyId}/runs/${runId}/log?offset=${offset}&limitBytes=${limitBytes}`, { schema: RunLogChunk, ...(signal ? { signal } : {}) });
}
export function fetchTaskRuns(companyId: string, taskId: string, signal?: AbortSignal): Promise<RunList> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/runs`, { schema: RunList, ...(signal ? { signal } : {}) });
}
/** The runs that changed the task while they ran on another task, or on none. Newest first. */
export function fetchTaskRunsElsewhere(companyId: string, taskId: string, signal?: AbortSignal): Promise<RunElsewhereList> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/runs/elsewhere`, { schema: RunElsewhereList, ...(signal ? { signal } : {}) });
}
export function cancelRun(companyId: string, runId: string): Promise<Run> {
  return apiFetch(`/companies/${companyId}/runs/${runId}/cancel`, { method: "POST", schema: Run });
}
export function retryRun(companyId: string, runId: string): Promise<WakeupResult> {
  return apiFetch(`/companies/${companyId}/runs/${runId}/retry-now`, { method: "POST", schema: WakeupResult });
}
export function decideWatchdog(companyId: string, runId: string, input: WatchdogDecisionCreate): Promise<WatchdogDecision> {
  return apiFetch(`/companies/${companyId}/runs/${runId}/watchdog-decisions`, { method: "POST", body: input, schema: WatchdogDecision });
}

export function useRuns(companyId: string, filters: RunFilters = {}) {
  return useQuery({ queryKey: queryKeys.runs(companyId, filters), queryFn: ({ signal }) => fetchRuns(companyId, filters, undefined, signal) });
}

/**
 * Refetches every 5 s while anything is live, and every 15 s while nothing is: a run the runtime starts on its
 * own has to show up without a reload.
 *
 * `enabled` because this is now called from the sidebar, which renders before the slug has resolved to a company
 * — and a query that is not gated fires at `/companies//runs/live` on every page load.
 */
export function useLiveRuns(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.liveRuns(companyId),
    queryFn: ({ signal }) => fetchLiveRuns(companyId, signal),
    enabled: options.enabled ?? true,
    refetchInterval: (query) => pollWhileClosed(query.state.data ? (query.state.data.items.length > 0 ? 5000 : 15000) : false),
  });
}

export function useRun(companyId: string, runId: string) {
  return useQuery({
    queryKey: queryKeys.run(companyId, runId),
    queryFn: ({ signal }) => fetchRun(companyId, runId, signal),
    refetchInterval: (query) => pollWhileClosed(query.state.data && isLiveStatus(query.state.data.status) ? 5000 : false),
  });
}

/** Task 8.4: the ids of the tasks a run touched or made. */
export function useRunTasks(companyId: string, runId: string) {
  return useQuery({
    queryKey: queryKeys.runTasks(companyId, runId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/runs/${runId}/tasks`, { schema: RunTaskIds, signal }),
  });
}

/** The stored events of a finished run; the live ones come through useRunStream. */
export function useRunEvents(companyId: string, runId: string, options: { enabled: boolean }) {
  return useQuery({ queryKey: queryKeys.runEvents(companyId, runId), queryFn: ({ signal }) => fetchRunEvents(companyId, runId, 0, 1000, signal), enabled: options.enabled });
}

export function useRunLog(companyId: string, runId: string, offset: number, options: { enabled: boolean; refetchMs: number | false }) {
  return useQuery({
    queryKey: queryKeys.runLog(companyId, runId, offset),
    queryFn: ({ signal }) => fetchRunLog(companyId, runId, offset, TAIL_BYTES, signal),
    enabled: options.enabled,
    refetchInterval: options.refetchMs,
  });
}

/** The task's runs, newest first; polled while one is live so the thread's block flips to Finished on its own. */
export function useTaskRuns(companyId: string, taskId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.taskRuns(companyId, taskId),
    queryFn: ({ signal }) => fetchTaskRuns(companyId, taskId, signal),
    enabled: options.enabled ?? true,
    refetchInterval: (query) => pollWhileClosed(query.state.data?.items.some((run) => isLiveStatus(run.status)) ? 5000 : false),
  });
}

/** The runs from other tasks that changed this one. It refetches while one of them is live, as the task's own runs do. */
export function useTaskRunsElsewhere(companyId: string, taskId: string) {
  return useQuery({
    queryKey: queryKeys.taskRunsElsewhere(companyId, taskId),
    queryFn: ({ signal }) => fetchTaskRunsElsewhere(companyId, taskId, signal),
    refetchInterval: (query) => pollWhileClosed(query.state.data?.items.some((run) => isLiveStatus(run.status)) ? 5000 : false),
  });
}

function useRunMutation<TResult, TInput>(companyId: string, fn: (companyId: string, input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: TInput) => fn(companyId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export const useCancelRun = (companyId: string) => useRunMutation(companyId, cancelRun);
export const useRetryRun = (companyId: string) => useRunMutation(companyId, retryRun);
export function useWatchdogDecision(companyId: string, runId: string) {
  return useRunMutation(companyId, (company: string, input: WatchdogDecisionCreate) => decideWatchdog(company, runId, input));
}

/**
 * The ids of the agents with a running run. The rail and the agent page read this one set, so the working dot, the
 * word and the agent character agree. It reads the live runs query, so it adds no request.
 */
export function useWorkingAgents(companyId: string, options: { enabled?: boolean } = {}): ReadonlySet<string> {
  const live = useLiveRuns(companyId, options);
  return useMemo(() => new Set((live.data?.items ?? []).filter((item) => item.run.status === "running").map((item) => item.agent.id)), [live.data]);
}
