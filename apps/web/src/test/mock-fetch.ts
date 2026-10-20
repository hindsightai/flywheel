export interface MockRoute {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** The full path including `/api/v1` and any query string, or a RegExp over it. */
  path: string | RegExp;
  /** Defaults: 200, or 201 for POST and 204 for DELETE. */
  status?: number;
  /**
   * The JSON body, or a function of the parsed request body that returns it. The request URL is passed as a
   * second argument, because a route matched by RegExp has its identifying part in the path — a PUT to
   * `/secrets/{key}` carries only `{ value }` in its body, and a stateful mock still has to know the key.
   */
  body?: unknown;
}

export interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
}

/**
 * Replaces global.fetch with a route table. jsdom has no Response class, so the mock returns
 * the minimal shape apiFetch uses: ok, status, json(). Returns the calls for assertions.
 */
export function mockFetch(routes: MockRoute[]): RecordedCall[] {
  const calls: RecordedCall[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const requestBody: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body: requestBody });
    const route = routes.find((r) => (r.method ?? "GET") === method && (typeof r.path === "string" ? r.path === url : r.path.test(url)));
    if (!route) return jsonResponse(404, apiError("not_found", `No mock for ${method} ${url}`));
    const status = route.status ?? (method === "POST" ? 201 : method === "DELETE" ? 204 : 200);
    const body = typeof route.body === "function" ? (route.body as (b: unknown, requestUrl: string) => unknown)(requestBody, url) : route.body;
    return jsonResponse(status, body);
  };
  global.fetch = jest.fn(impl) as unknown as typeof fetch;
  return calls;
}

/** fetch rejects, as it does when the server (or the Next rewrite target) is down. */
export function failingFetch(reason = "connect ECONNREFUSED 127.0.0.1:4800"): void {
  global.fetch = jest.fn(async () => {
    throw new TypeError(reason);
  }) as unknown as typeof fetch;
}

export function apiError(code: string, message: string, details?: Record<string, unknown>) {
  return { error: { code, message, requestId: "req-test", ...(details ? { details } : {}) } };
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  };
}

/** fetch never settles: for asserting loading states. */
export function pendingFetch(): void {
  global.fetch = jest.fn(() => new Promise<never>(() => {})) as unknown as typeof fetch;
}
