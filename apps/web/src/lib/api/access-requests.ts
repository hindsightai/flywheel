"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AccessRequest, AccessRequestSignInResult, AccessRequestView } from "@hindsight-os/shared";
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
export const decideAccessRequest = (companyId: string, id: string, body: { status: "connected" | "declined"; connectionId?: string; note?: string }): Promise<unknown> =>
  apiFetch(`/companies/${companyId}/access-requests/${id}/decide`, { method: "POST", body });

export function fetchAccessRequests(companyId: string, signal?: AbortSignal): Promise<AccessRequestView> {
  return apiFetch(`/companies/${companyId}/access-requests`, { schema: AccessRequestView, ...(signal ? { signal } : {}) });
}

/**
 * The asks with the doors beside them. The Chief's own read already carries the pending asks, so this is read for
 * the one thing it cannot derive: which connection is the company's browser, whose page takes a saved login.
 */
export function useAccessRequests(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.accessRequests(companyId), queryFn: ({ signal }) => fetchAccessRequests(companyId, signal), enabled: options.enabled ?? true });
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
    mutationFn: ({ id, url }: { id: string; url?: string }) =>
      apiFetch(`/companies/${companyId}/access-requests/${id}/sign-in`, { method: "POST", body: url ? { url } : {}, schema: AccessRequestSignInResult }),
    onError: (err) => toastError(err),
  });
}

/**
 * "Let it read the web": the answer to an ask no connector can answer.
 *
 * `WebSearch` and `WebFetch` are a switch on the asking agent's harness, so the server turns that switch on and
 * closes the ask together. The Boss presses one button. Before this the row sent him to the connector catalogue,
 * which holds nothing that grants web reading.
 */
export function useAllowWebForAccessRequest(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/companies/${companyId}/access-requests/${id}/allow-web`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useDeclineAccessRequest(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (id: string) => decideAccessRequest(companyId, id, { status: "declined" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * "Mark connected": the operator names the connection that answers the ask, which is what lets a key result
 * measured on that platform start reading its number. One invalidation of the company covers the Chief's state,
 * the inbox and this list together.
 */
export function useMarkAccessRequestConnected(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ id, connectionId }: { id: string; connectionId: string }) => decideAccessRequest(companyId, id, { status: "connected", connectionId }),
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
    mutationFn: ({ id, identityId }: { id: string; identityId: string }) => apiFetch(`/companies/${companyId}/access-requests/${id}/use-saved-login`, { method: "POST", body: { identityId }, schema: AccessRequest }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}
