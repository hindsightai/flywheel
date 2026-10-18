import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import type { ApiError, ApiErrorCode } from "@hindsight-os/shared";
import { HindsightError } from "@hindsight-os/hindsight-client";

export class DomainError extends Error {
  constructor(readonly code: ApiErrorCode, readonly status: number, message: string, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = "DomainError";
  }
}
export class NotFoundError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("not_found", 404, message, details); }
}
export class ConflictError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("conflict", 409, message, details); }
}
export class ValidationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("validation_failed", 400, message, details); }
}

export function errorBody(code: ApiErrorCode, message: string, requestId: string, details?: Record<string, unknown>): ApiError {
  return { error: { code, message, requestId, ...(details ? { details } : {}) } };
}

export function toErrorResponse(err: unknown, c: Context): Response {
  const requestId = c.get("requestId") as string;
  if (err instanceof DomainError) {
    return c.json(errorBody(err.code, err.message, requestId, err.details), err.status as 400);
  }
  if (err instanceof ZodError) {
    const fields = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return c.json(errorBody("validation_failed", "Request validation failed", requestId, { fields }), 400);
  }
  if (err instanceof HindsightError) {
    const details: Record<string, unknown> = { operation: err.operation };
    if (err.bankId) details.bankId = err.bankId;
    return c.json(errorBody("hindsight_unavailable", err.message, requestId, details), 502);
  }
  if (err instanceof HTTPException) {
    const code: ApiErrorCode = err.status === 404 ? "not_found" : "internal";
    return c.json(errorBody(code, err.message || "Request failed", requestId), err.status as 404);
  }
  console.error(`[${requestId}]`, err);
  return c.json(errorBody("internal", "Internal server error", requestId), 500);
}
