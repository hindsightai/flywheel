"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AccessRequest, type RecheckAccessResource, AccessRequestSignInResult, AccessRequestView } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * P10b D7: answering an agent that asked for an *account*.
 *
 * No credential passes through here. The account itself is connected where the product already connects accounts —
 * the Connectors page, or a saved login on the company's browser connection — and these two writes only record
 * which connection answered the ask, or that the answer is no.
 */
export const decideAccessRequest = (companyId: string, id: string, body: { status: "connected" | "declined"; connectionId?: string; note?: string; expectedAttemptId?: string | undefined }): Promise<unknown> =>
  apiFetch(`/companies/${companyId}/access-requests/${id}/decide`, { method: "POST", body });

export function fetchAccessRequests(companyId: string, signal?: AbortSignal): Promise<AccessRequestView> {
  return apiFetch(`/companies/${companyId}/access-requests`, { schema: AccessRequestView, ...(signal ? { signal } : {}) });
}

/**
 * The asks with the doors beside them. The Chief's own read already carries the pending asks, so this is read for
 * the one thing it cannot derive: which connection is the company's browser, whose page takes a saved login.
 */
export function useAccessRequests(companyId: string, options: { enabled?: boolean; poll?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.accessRequests(companyId), queryFn: ({ signal }) => fetchAccessRequests(companyId, signal), enabled: options.enabled ?? true, refetchInterval: options.poll ? 2500 : false });
}

/**
 * "Sign in once": the server opens a browser at the account's sign-in page and answers where it is.
 *
 * One call for every step, because each step on its own is a page the Boss would have to understand. The server
 * opens the company's browser if it has none, finds or makes the saved login for the site, and starts the browser
 * on the sign-in task. The caller then goes to that task's Browser tab and signs in.
 */
export function useSignInForAccessRequest(companyId: string) {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; url?: string; expectedAttemptId?: string | undefined }) =>
      apiFetch(`/companies/${companyId}/access-requests/${id}/sign-in`, { method: "POST", body, schema: AccessRequestSignInResult }),
    onError: (err) => toastError(err),
  });
}

export function useDeclineAccessRequest(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ id, expectedAttemptId }: { id: string; expectedAttemptId?: string | undefined }) => decideAccessRequest(companyId, id, { status: "declined", expectedAttemptId }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * "Use your saved login for this site too": the yes to `sameLogin`. The saved login takes the asked site, and the
 * ask closes as connected. A no is a decline, through `useDeclineAccessRequest`.
 */
export function useUseSavedLogin(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; identityId: string; expectedAttemptId?: string | undefined }) => apiFetch(`/companies/${companyId}/access-requests/${id}/use-saved-login`, { method: "POST", body, schema: AccessRequest }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useRecheckResource(companyId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: RecheckAccessResource & { id: string }) =>
      apiFetch(`/companies/${companyId}/access-requests/${id}/recheck`, { method: "POST", body, schema: AccessRequest }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.accessRequests(companyId) }),
  });
}
