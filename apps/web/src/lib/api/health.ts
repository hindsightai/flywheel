import { useQuery } from "@tanstack/react-query";
import { HealthResponse, RuntimeHealth } from "@hindsight-os/shared";
import { apiFetch, API_PREFIX, isApiError, ApiClientError } from "./client";
import { queryKeys } from "./keys";

/** Spec §7: the shell polls health every 30 seconds. */
export const HEALTH_POLL_MS = 30_000;
/** While the server does not answer, the shell asks again this often, so the page comes back soon after the server. */
export const HEALTH_RETRY_MS = 10_000;
/** The health check answers at once from a running server. Past this, the server counts as unreachable. */
const HEALTH_TIMEOUT_MS = 10_000;

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const startedAt = performance.now();
  try {
    return await apiFetch("/health", { schema: HealthResponse, signal, timeoutMs: HEALTH_TIMEOUT_MS });
  } catch (error) {
    if (!isApiError(error) || signal?.aborted) throw error;
    const url = new URL(API_PREFIX + "/health", window.location.origin);
    const entries = performance.getEntriesByName?.(url.href, "resource") ?? [];
    const timing = entries.findLast((entry) => entry.startTime >= startedAt) as PerformanceResourceTiming | undefined;
    throw new ApiClientError({
      code: error.code, status: error.status, message: error.message, cause: error,
      ...(error.requestId ? { requestId: error.requestId } : {}),
      details: { ...error.details, protocol: timing?.nextHopProtocol || undefined },
    });
  }
}

export function useHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: (query) => (query.state.status === "error" ? HEALTH_RETRY_MS : HEALTH_POLL_MS),
    retry: false,
  });
}

/** Part E, Task E2: whether this organization's agents can save files and run commands. Polled with the health check. */
export function useRuntimeHealth(companyId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.runtimeHealth(companyId ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/runtime-health`, { schema: RuntimeHealth, signal, timeoutMs: HEALTH_TIMEOUT_MS }),
    enabled: Boolean(companyId),
    refetchInterval: HEALTH_POLL_MS,
    retry: false,
  });
}
