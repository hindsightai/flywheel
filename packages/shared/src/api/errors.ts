import { z } from "zod";

export const ApiErrorCode = z.enum([
  "validation_failed",
  "not_found",
  "conflict",
  "hindsight_unavailable",
  "internal",
]);

export const ApiError = z
  .object({
    error: z.object({
      code: ApiErrorCode,
      message: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
      requestId: z.string().optional(),
    }),
  })
  .meta({ id: "ApiError" });

export type ApiErrorCode = z.infer<typeof ApiErrorCode>;
export type ApiError = z.infer<typeof ApiError>;
