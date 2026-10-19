import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClaudeLoginSession, DetectedHarnessList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** `companyId` is passed so the company's stored keys and tokens count as a sign-in for the harness that uses them. */
export function fetchHarnesses(companyId: string | null, signal?: AbortSignal): Promise<DetectedHarnessList> {
  const query = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  return apiFetch(`/instance/harnesses${query}`, { schema: DetectedHarnessList, ...(signal ? { signal } : {}) });
}

/** Detection is cached server-side for a minute; the page need not refetch on focus. "Check again" calls `refetch()`, which always goes out. */
export function useHarnesses(companyId: string | null = null) {
  return useQuery({ queryKey: queryKeys.harnesses(companyId), queryFn: ({ signal }) => fetchHarnesses(companyId, signal), staleTime: 60_000 });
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
