import { z } from "zod";

export const ApiErrorCode = z.enum([
  "validation_failed",
  "not_found",
  "conflict",
  "hindsight_unavailable",
  "internal",
  "unauthorized",
  "forbidden",
  "run_not_active",
  "missing_claim",
  /** The web app's /api proxy could not reach the server (apps/web/src/app/api/[...path]/route.ts). */
  "api_unreachable",
  /** This instance has no secrets key, so a secret cannot be stored (the CLI's `onboard` generates one). */
  "secrets_unavailable",
]);

export const ApiError = z
  .object({
    error: z.object({
      code: ApiErrorCode,
      message: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
      requestId: z.string(),
    }),
  })
  .meta({ id: "ApiError" });

export type ApiErrorCode = z.infer<typeof ApiErrorCode>;
export type ApiError = z.infer<typeof ApiError>;
