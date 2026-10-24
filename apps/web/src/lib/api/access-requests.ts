"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AccessRequestView } from "@hindsight-os/shared";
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

export function useDeclineAccessRequest(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => decideAccessRequest(companyId, id, { status: "declined" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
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
