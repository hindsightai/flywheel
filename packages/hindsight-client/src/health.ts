export type HealthResult =
  | { ok: true; latencyMs: number }
  | { ok: false; latencyMs: number; error: string };

export interface HealthOptions {
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Walks `cause` chains and AggregateErrors so the operator sees the real reason, not undici's generic "fetch failed". */
export function describeError(err: unknown): string {
  if (err instanceof AggregateError && err.errors.length > 0) {
    return err.errors.map(describeError).join("; ");
  }
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause !== undefined && cause !== null) return describeError(cause);
    const code = (err as Error & { code?: string }).code;
    return err.message || code || err.name;
  }
  return String(err);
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
