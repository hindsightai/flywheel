import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";
import type { ApiError, ApiErrorCode } from "@hindsight-os/shared";
import { describeError } from "@hindsight-os/shared";
import { HindsightError } from "@hindsight-os/hindsight-client";
import { isLockConflict } from "./db/errors";
import type { AppEnv } from "./env";

export class DomainError extends Error {
  constructor(readonly code: ApiErrorCode, readonly status: ContentfulStatusCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = "DomainError";
  }
}
export class NotFoundError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("not_found", 404, message, details); }
}
/** `details.code` is promoted onto `error.code` the way `ForbiddenError` promotes its own; the status stays 409. */
export class ConflictError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(typeof details?.code === "string" ? (details.code as ApiErrorCode) : "conflict", 409, message, details);
  }
}
export class ValidationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("validation_failed", 400, message, details); }
}
export class UnauthorizedError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("unauthorized", 401, message, details); }
}
/**
 * 416. The request named a byte range the file does not hold.
 *
 * `totalBytes` is on the error so a caller can say how long the file really is. A player that asks past the end
 * has to learn it asked wrongly; handing it the last bytes instead would show the wrong frame.
 */
export class RangeNotSatisfiableError extends DomainError {
  constructor(message: string, readonly totalBytes: number) {
    super("range_not_satisfiable", 416, message, { totalBytes });
  }
}
/** `details.code = "run_not_active"` or `"missing_claim"` answers that code; the status stays 403. */
export class ForbiddenError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(typeof details?.code === "string" ? (details.code as ApiErrorCode) : "forbidden", 403, message, details);
  }
}

/** HTTPExceptions raised by Hono itself (and by middleware) carry only a status; map it to our vocabulary. */
const HTTP_CODES: Partial<Record<number, ApiErrorCode>> = {
  400: "validation_failed",
  404: "not_found",
  409: "conflict",
};

/** Part 9 pass test, M7: what the caller reads when Postgres aborted its request for a deadlock. */
export const LOCK_CONFLICT = "Another change to the same records ran at the same time. Send the request again.";

export function errorBody(code: ApiErrorCode, message: string, requestId: string, details?: Record<string, unknown>): ApiError {
  return { error: { code, message, requestId, ...(details ? { details } : {}) } };
}

export function toErrorResponse(err: unknown, c: Context<AppEnv>): Response {
  const requestId = c.get("requestId");
  if (err instanceof DomainError) {
    return c.json(errorBody(err.code, err.message, requestId, err.details), err.status);
  }
  if (err instanceof ZodError) {
    const fields = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return c.json(errorBody("validation_failed", "Request validation failed", requestId, { fields }), 400);
  }
  if (err instanceof HindsightError) {
    const details: Record<string, unknown> = { operation: err.operation };
    if (err.bankId) details.bankId = err.bankId;
    c.get("log").warn(err.message, { requestId, operation: err.operation, ...(err.bankId ? { bankId: err.bankId } : {}) });
    return c.json(errorBody("hindsight_unavailable", err.message, requestId, details), 502);
  }
  if (err instanceof HTTPException) {
    const code = HTTP_CODES[err.status] ?? "internal";
    return c.json(errorBody(code, err.message || "Request failed", requestId), err.status);
  }
  // A deadlock is no fault of the request. The same request succeeds when the caller sends it again.
  if (isLockConflict(err)) {
    c.get("log").warn("a request met a lock conflict", { requestId, error: describeError(err) });
    return c.json(errorBody("conflict", LOCK_CONFLICT, requestId), 409);
  }
  // Unknown failure: the detail (and stack) belong in the log, never in the response.
  c.get("log").error("Unhandled error", {
    requestId,
    error: describeError(err),
    ...(err instanceof Error && err.stack ? { stack: err.stack } : {}),
  });
  return c.json(errorBody("internal", "Internal server error", requestId), 500);
}
