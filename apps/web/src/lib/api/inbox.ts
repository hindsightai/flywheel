import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function fetchInbox(companyId: string, signal?: AbortSignal): Promise<Inbox> {
  return apiFetch(`/companies/${companyId}/inbox`, { schema: Inbox, ...(signal ? { signal } : {}) });
}

export function markTaskRead(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/read`, { method: "PUT" });
}

export function dismissInboxTask(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/dismiss`, { method: "POST" });
}

/** Spec §6: the current user's open tasks plus every task in review, each with a reason and an unread flag. Also feeds the sidebar count. */
export function useInbox(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.inbox(companyId), queryFn: ({ signal }) => fetchInbox(companyId, signal), enabled: options.enabled ?? true });
}

/** Fired by the task page on open. Silent on failure: the row simply stays unread. Refreshes the badge and the overview tile, not the task just loaded. */
export function useMarkTaskRead(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => markTaskRead(companyId, taskId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview(companyId) });
    },
  });
}

export function useDismissInboxTask(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (taskId: string) => dismissInboxTask(companyId, taskId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}
