import type { ProbeResult } from "@hindsight-os/shared";
import { describeError } from "@hindsight-os/shared";

/** Alias kept so callers can keep saying `HealthResult`; it is the shared probe shape. */
export type HealthResult = ProbeResult;

export interface HealthOptions {
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Liveness probe: GET {baseUrl}/health with a short timeout.
 * Hindsight answers 503 when its database is down; that and any transport
 * error map to { ok: false, error }. This deliberately uses plain fetch so it
 * works before the generated client is built.
 * `baseUrl` must be the Hindsight origin; any path on it is discarded.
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
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, latencyMs, error: `Hindsight /health timed out after ${timeoutMs}ms` };
    }
    return { ok: false, latencyMs, error: `Hindsight request failed: ${describeError(err)}` };
  } finally {
    clearTimeout(timer);
  }
}
