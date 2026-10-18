import { ApiError } from "@hindsight-os/shared";

/** Reusable OpenAPI response for the single error shape; every route documents its failures with this. */
export const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: ApiError } },
});
