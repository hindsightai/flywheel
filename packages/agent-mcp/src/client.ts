import type { AgentMcpEnv } from "./env";

export class ApiCallError extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super(`HTTP ${status}`);
  }
}

/** One fetch wrapper: bearer key on every call, the run id header on every call (reads are allowed with it; writes need it). */
export function createApiClient(env: AgentMcpEnv, fetchImpl: typeof fetch = fetch) {
  return async function call<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    if (!path.startsWith("/api/v1/") || path.includes("..")) throw new ApiCallError(400, { error: { code: "validation_failed", message: "path must start with /api/v1/ and contain no .." } });
    const headers: Record<string, string> = { authorization: `Bearer ${env.apiKey}`, accept: "application/json" };
    if (env.runId) headers["x-hos-run-id"] = env.runId;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetchImpl(`${env.apiUrl}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (!res.ok) throw new ApiCallError(res.status, parsed);
    return parsed as T;
  };
}
export type ApiCall = ReturnType<typeof createApiClient>;
