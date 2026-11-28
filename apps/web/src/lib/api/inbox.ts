import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnnouncementList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function markTaskRead(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/read`, { method: "PUT" });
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
