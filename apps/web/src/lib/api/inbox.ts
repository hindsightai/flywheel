import { useQuery } from "@tanstack/react-query";
import { Inbox } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchInbox(companyId: string, signal?: AbortSignal): Promise<Inbox> {
  return apiFetch(`/companies/${companyId}/inbox`, { schema: Inbox, ...(signal ? { signal } : {}) });
}

/** Spec §6: the current user's open tasks plus every task in review, each with a reason. Also feeds the sidebar count. */
export function useInbox(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.inbox(companyId), queryFn: ({ signal }) => fetchInbox(companyId, signal), enabled: options.enabled ?? true });
}
