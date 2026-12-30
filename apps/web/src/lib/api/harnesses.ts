import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClaudeLoginSession, DetectedHarnessList, type DetectedHarnessKind } from "@hindsightai/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

interface DiscoveryScope {
  runtimeId?: string;
  agentId?: string;
}

export function fetchHarnesses(companyId: string | null, signal?: AbortSignal, scope: DiscoveryScope = {}): Promise<DetectedHarnessList> {
  const params = new URLSearchParams({ ...scope });
  if (companyId) params.set("companyId", companyId);
  const query = params.toString();
  return apiFetch(`/instance/harnesses${query ? `?${query}` : ""}`, { schema: DetectedHarnessList, signal });
}

export function useHarnesses(companyId: string | null = null, scope: DiscoveryScope = {}) {
  const client = useQueryClient();
  const { agentId, runtimeId } = scope;
  const key = useMemo(() => [...queryKeys.harnesses(companyId), { agentId, runtimeId }], [companyId, agentId, runtimeId]);
  const priorVisit = useMemo(() => client.getQueryData<DetectedHarnessList>(key), [client, key]);
  const query = useQuery({
    queryKey: key,
    structuralSharing: false,
    queryFn: ({ signal }) => fetchHarnesses(companyId, signal, scope),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    // The account-change listener clears the prior account before refreshing on tab visibility.
    refetchOnWindowFocus: false,
    refetchInterval: query => query.state.data?.items.some(h => h.modelCheck?.checking || h.releaseCheck?.checking) ? 1200 : false,
  });
  // Another tab or the CLI may have changed accounts while this picker was closed.
  // Even a fresh-looking query belongs to the previous visit until the server confirms its scope.
  const verified = query.isSuccess && query.data !== priorVisit;
  return { ...query, data: verified ? query.data : undefined, isPending: !verified && !query.isError };
}

export function useRefreshHarness(companyId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (target: DiscoveryScope & { kind: DetectedHarnessKind }) => apiFetch("/instance/harnesses/refresh", {
      method: "POST", body: { companyId, ...target },
    }),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.harnesses(companyId) }),
    onError: err => toastError(err),
  });
}

/** The Claude Code sign-in session: the server drives `claude setup-token`; the browser only opens the page and relays the code. */
export const claudeLogin = {
  start: (companyId: string) => apiFetch("/instance/harnesses/claude_local/login", { method: "POST", body: { companyId }, schema: ClaudeLoginSession }),
  get: (id: string, signal?: AbortSignal) => apiFetch(`/instance/harnesses/claude_local/login/${id}`, { schema: ClaudeLoginSession, ...(signal ? { signal } : {}) }),
  code: (id: string, code: string) => apiFetch(`/instance/harnesses/claude_local/login/${id}/code`, { method: "POST", body: { code }, schema: ClaudeLoginSession }),
  cancel: (id: string) => apiFetch(`/instance/harnesses/claude_local/login/${id}/cancel`, { method: "POST", schema: ClaudeLoginSession }),
};

const SETTLED = ["completed", "failed", "cancelled"];

/** Polls a sign-in session every second while it is live. */
export function useClaudeLoginSession(id: string | null) {
  return useQuery({
    queryKey: queryKeys.claudeLogin(id ?? "none"),
    queryFn: ({ signal }) => claudeLogin.get(id as string, signal),
    enabled: id !== null,
    refetchInterval: (query) => (query.state.data && SETTLED.includes(query.state.data.status) ? false : 1000),
  });
}

export function useStartClaudeLogin() {
  const toastError = useErrorToast();
  return useMutation({ mutationFn: claudeLogin.start, onError: (err) => toastError(err) });
}

export function useSubmitClaudeCode() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ id, code }: { id: string; code: string }) => claudeLogin.code(id, code),
    onSuccess: (session) => queryClient.setQueryData(queryKeys.claudeLogin(session.id), session),
    onError: (err) => toastError(err),
  });
}
