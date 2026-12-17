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
    if (env.runId) headers["x-flywheel-run-id"] = env.runId;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetchImpl(`${env.apiUrl}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        // An HTML error page from a proxy, or a truncated body: still a tool result the model can read, not a thrown SyntaxError.
        throw new ApiCallError(res.status, { error: { code: "bad_response", message: `${method} ${path} answered ${res.status} with a non-JSON body: ${text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200)}` } });
      }
    }
    if (!res.ok) throw new ApiCallError(res.status, parsed);
    return parsed as T;
  };
}
export type ApiCall = ReturnType<typeof createApiClient>;
