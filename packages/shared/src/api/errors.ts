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
  // P3: `ForbiddenError` promotes `details.code` to `error.code` (apps/server/src/errors.ts), so every code a 403 can
  // carry has to be in this enum or the response body fails its own `ApiError` contract.
  "outside_boundary",
  /** The route is not on the agent allowlist (apps/server/src/auth/agent-surface.ts): the operator's surface, refused to an agent key. */
  "operator_only",
  "assignment_blocked",
  "not_requester",
  "not_the_asker",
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
