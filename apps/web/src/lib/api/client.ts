import { ApiError, type ApiErrorCode } from "@hindsight-os/shared";

/** The server's codes plus two the client adds: fetch rejected, or the body was not what the schema expects. */
export type ApiClientErrorCode = ApiErrorCode | "network" | "unexpected_response";

export interface ApiClientErrorInit {
  code: ApiClientErrorCode;
  message: string;
  status: number;
  requestId?: string;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class ApiClientError extends Error {
  readonly code: ApiClientErrorCode;
  readonly status: number;
  readonly requestId: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(init: ApiClientErrorInit) {
    super(init.message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = "ApiClientError";
    this.code = init.code;
    this.status = init.status;
    this.requestId = init.requestId;
    this.details = init.details;
  }
}

/** Structural view of a Zod schema; apps/web does not depend on zod directly. */
export interface ResponseParser<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: unknown };
}

export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRequestOptions<T> {
  method?: ApiMethod;
  body?: unknown;
  /** Parses the JSON body. Omit for routes that answer 204. */
  schema?: ResponseParser<T>;
  /** TanStack passes its query signal so an unmounted or superseded query aborts its request. */
  signal?: AbortSignal | undefined;
}

export const API_PREFIX = "/api/v1";

/** In the browser the API is same-origin through the Next rewrite; a server component calls the server directly. */
export function apiOrigin(): string {
  if (typeof window !== "undefined") return "";
  return (process.env.HOS_API_URL ?? "http://localhost:4800").replace(/\/+$/, "");
}

export async function apiFetch<T = void>(path: string, options: ApiRequestOptions<T> = {}): Promise<T> {
  const method = options.method ?? "GET";
  const init: RequestInit = { method, cache: "no-store" };
  if (options.body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  if (options.signal) init.signal = options.signal;

  let res: Response;
  try {
    res = await fetch(`${apiOrigin()}${API_PREFIX}${path}`, init);
  } catch (cause) {
    throw new ApiClientError({ code: "network", status: 0, message: "The API is unreachable", cause });
  }
  if (!res.ok) throw await toApiClientError(res, method, path);
  if (!options.schema || res.status === 204) return undefined as T;

  const json: unknown = await res.json().catch(() => undefined);
  const parsed = options.schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiClientError({
      code: "unexpected_response",
      status: res.status,
      message: `Unexpected response from ${method} ${API_PREFIX}${path}`,
      cause: parsed.error,
    });
  }
  return parsed.data;
}

/** The general code for a status, for a refusal whose own code the shared list does not name. */
const STATUS_CODES: Partial<Record<number, ApiErrorCode>> = { 400: "validation_failed", 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict" };

async function toApiClientError(res: Response, method: string, path: string): Promise<ApiClientError> {
  const json: unknown = await res.json().catch(() => undefined);
  const parsed = ApiError.safeParse(json);
  if (parsed.success) {
    const { code, message, requestId, details } = parsed.data.error;
    return new ApiClientError({ code, message, status: res.status, requestId, ...(details ? { details } : {}) });
  }
  // A code the shared list does not name still carries the server's sentence. Run six: "nothing_to_review" was not
  // in the list, so the person read "failed with 409" in place of the reason.
  const error = json !== null && typeof json === "object" ? (json as { error?: { message?: unknown; requestId?: unknown; details?: unknown } }).error : undefined;
  if (error && typeof error.message === "string" && error.message.trim()) {
    const details = error.details !== null && typeof error.details === "object" && !Array.isArray(error.details) ? (error.details as Record<string, unknown>) : undefined;
    return new ApiClientError({ code: STATUS_CODES[res.status] ?? "internal", message: error.message, status: res.status, ...(typeof error.requestId === "string" ? { requestId: error.requestId } : {}), ...(details ? { details } : {}) });
  }
  // A non-JSON failure: typically the Next rewrite answering for an unreachable server.
  return new ApiClientError({ code: "unexpected_response", status: res.status, message: `${method} ${API_PREFIX}${path} failed with ${res.status}` });
}

export function isApiError(err: unknown, code?: ApiClientErrorCode): err is ApiClientError {
  return err instanceof ApiClientError && (code === undefined || err.code === code);
}

/** `details.fields` of a validation_failed error as a path → message map, for inline form errors. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!isApiError(err, "validation_failed")) return {};
  const fields = err.details?.fields;
  if (!Array.isArray(fields)) return {};
  const out: Record<string, string> = {};
  for (const field of fields) {
    if (field && typeof field === "object" && "path" in field && "message" in field) {
      const { path, message } = field as { path: unknown; message: unknown };
      if (typeof path === "string" && typeof message === "string") out[path] = message;
    }
  }
  return out;
}
