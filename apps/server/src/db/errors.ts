/** Walks `DrizzleQueryError` → postgres.js `PostgresError` cause chains for the SQLSTATE code. */
export function pgErrorCode(err: unknown): string | undefined {
  let cursor: unknown = err;
  while (cursor instanceof Error) {
    const code = (cursor as Error & { code?: unknown }).code;
    if (typeof code === "string") return code;
    cursor = (cursor as Error & { cause?: unknown }).cause;
  }
  return undefined;
}

export const isUniqueViolation = (err: unknown): boolean => pgErrorCode(err) === "23505";
