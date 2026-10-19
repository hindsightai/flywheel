import { useQuery } from "@tanstack/react-query";
import { HealthResponse } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** Spec §7: the shell polls health every 30 seconds. */
export const HEALTH_POLL_MS = 30_000;

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiFetch("/health", { schema: HealthResponse, signal });
}

export function useHealth() {
  return useQuery({ queryKey: queryKeys.health, queryFn: ({ signal }) => fetchHealth(signal), refetchInterval: HEALTH_POLL_MS, retry: false });
}
