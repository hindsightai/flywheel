import { useQuery } from "@tanstack/react-query";
import { ActivityHub } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";
import { pollWhileClosed } from "@/lib/live/stream-state";

export function fetchActivity(companyId: string, signal?: AbortSignal): Promise<ActivityHub> {
  return apiFetch(`/companies/${companyId}/activity`, { schema: ActivityHub, ...(signal ? { signal } : {}) });
}
export function useActivity(companyId: string) {
  return useQuery({ queryKey: queryKeys.activity(companyId), queryFn: ({ signal }) => fetchActivity(companyId, signal), refetchInterval: () => pollWhileClosed(15_000) });
}
