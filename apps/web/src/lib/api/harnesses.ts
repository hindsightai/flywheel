import { useQuery } from "@tanstack/react-query";
import { DetectedHarnessList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchHarnesses(signal?: AbortSignal): Promise<DetectedHarnessList> {
  return apiFetch("/instance/harnesses", { schema: DetectedHarnessList, ...(signal ? { signal } : {}) });
}

/** Detection is cached server-side for a minute; the page need not refetch on focus. */
export function useHarnesses() {
  return useQuery({ queryKey: queryKeys.harnesses, queryFn: ({ signal }) => fetchHarnesses(signal), staleTime: 60_000 });
}
