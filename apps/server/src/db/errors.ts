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

/** A deadlock (40P01) or a serialization failure (40001). Postgres aborts the transaction, and it can run again. */
export const isLockConflict = (err: unknown): boolean => {
  const code = pgErrorCode(err);
  return code === "40P01" || code === "40001";
};

/**
 * Part 9 pass test, M7: runs the work again when Postgres aborts it for a deadlock, up to three tries. Give it
 * the whole transaction, because Postgres rolls back all of an aborted one. Any other error goes to the caller.
 */
export async function retryOnLockConflict<T>(work: () => Promise<T>, tries = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (err) {
      if (attempt >= tries || !isLockConflict(err)) throw err;
    }
  }
}
