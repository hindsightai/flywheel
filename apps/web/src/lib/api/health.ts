import { useQuery } from "@tanstack/react-query";
import { HealthResponse } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** Spec §7: the shell polls health every 30 seconds. */
export const HEALTH_POLL_MS = 30_000;

export function fetchHealth(): Promise<HealthResponse> {
  return apiFetch("/health", { schema: HealthResponse });
}

export function useHealth() {
  return useQuery({ queryKey: queryKeys.health, queryFn: fetchHealth, refetchInterval: HEALTH_POLL_MS, retry: false });
}
