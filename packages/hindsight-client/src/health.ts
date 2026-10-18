export type HealthResult =
  | { ok: true; latencyMs: number }
  | { ok: false; latencyMs: number; error: string };

export interface HealthOptions {
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Liveness probe: GET {baseUrl}/health with a short timeout.
 * Hindsight answers 503 when its database is down; that and any transport
 * error map to { ok: false, error }. This deliberately uses plain fetch so it
 * works before the generated client is built.
 */
export async function health(baseUrl: string, options: HealthOptions = {}): Promise<HealthResult> {
  const timeoutMs = options.timeoutMs ?? 2000;
  const doFetch = options.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const res = await doFetch(new URL("/health", baseUrl).toString(), { signal: controller.signal });
    const latencyMs = Math.round(performance.now() - started);
    if (res.ok) return { ok: true, latencyMs };
    return { ok: false, latencyMs, error: `Hindsight /health returned ${res.status}` };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const aborted = err instanceof DOMException && err.name === "AbortError";
    const e = err as Error & { code?: string };
    const error = aborted ? `Hindsight /health timed out after ${timeoutMs}ms` : e.message || e.code || "Hindsight request failed";
    return { ok: false, latencyMs, error };
  } finally {
    clearTimeout(timer);
  }
}
