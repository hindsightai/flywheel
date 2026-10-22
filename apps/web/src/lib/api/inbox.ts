import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnnouncementList, Inbox, SidebarBadges, type InboxView } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function fetchInbox(companyId: string, view: InboxView = "all", signal?: AbortSignal): Promise<Inbox> {
  // `all` is the server's own default, so it is left off the URL: `?view=all` is noise in every log line
  // and every network panel, and the request it names is the one everybody makes.
  const query = view === "all" ? "" : `?view=${view}`;
  return apiFetch(`/companies/${companyId}/inbox${query}`, { schema: Inbox, ...(signal ? { signal } : {}) });
}

export function markTaskRead(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/read`, { method: "PUT" });
}

export function dismissInboxTask(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/dismiss`, { method: "POST" });
}

/**
 * Spec §6: the current user's open tasks plus every task in review, each with a reason and an unread flag.
 *
 * The view is part of the key, so switching tabs is a different query rather than a refetch of the same one —
 * which is what lets a tab render instantly the second time and keeps `all` cached while you look at `blocked`.
 */
export function useInbox(companyId: string, options: { enabled?: boolean; view?: InboxView } = {}) {
  const view = options.view ?? "all";
  return useQuery({
    queryKey: queryKeys.inboxView(companyId, view),
    queryFn: ({ signal }) => fetchInbox(companyId, view, signal),
    enabled: options.enabled ?? true,
  });
}

/** What this person has put away for good. A list rather than a view: no decisions and nothing to act on. */
export function useArchivedInbox(companyId: string) {
  return useQuery({ queryKey: queryKeys.inboxArchived(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/inbox/archived`, { schema: Inbox, signal }) });
}

export function useArchiveInboxTask(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ taskId, archived }: { taskId: string; archived: boolean }) =>
      apiFetch(`/companies/${companyId}/tasks/${taskId}/inbox-archive`, { method: archived ? "POST" : "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** Brings a dismissed task back now, rather than waiting for something to happen on it. */
export function useUndismissInboxTask(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (taskId: string) => apiFetch(`/companies/${companyId}/tasks/${taskId}/dismiss`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** Every sidebar count in one request, so a navigation does not fire five. */
export function useSidebarBadges(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.sidebarBadges(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/sidebar-badges`, { schema: SidebarBadges, signal }),
    enabled: options.enabled ?? true,
  });
}

export function useAnnouncements() {
  return useQuery({ queryKey: queryKeys.announcements, queryFn: ({ signal }) => apiFetch("/announcements/current", { schema: AnnouncementList, signal }) });
}

export function useDismissAnnouncement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/announcements/${id}/dismiss`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.announcements }),
  });
}

/** Fired by the task page on open. Silent on failure: the row simply stays unread. Refreshes the badge and the overview tile, not the task just loaded. */
export function useMarkTaskRead(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => markTaskRead(companyId, taskId),
    onSuccess: () => {
      // The prefix, so every view and the badges refresh together rather than one of them going stale.
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sidebarBadges(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview(companyId) });
    },
  });
}

export function approveHire(companyId: string, agentId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/approve`, { method: "POST" });
}

export function declineHire(companyId: string, agentId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/decline`, { method: "POST" });
}

/** The operator's answer to a hire an agent asked for. Both invalidate the whole company: the inbox, the badge, the agents list, and the org chart all change. */
export function useApproveHire(companyId: string) {
  return useHireAnswer(companyId, approveHire);
}

export function useDeclineHire(companyId: string) {
  return useHireAnswer(companyId, declineHire);
}

function useHireAnswer(companyId: string, answer: (companyId: string, agentId: string) => Promise<void>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (agentId: string) => answer(companyId, agentId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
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
