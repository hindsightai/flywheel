/** Walks `cause` chains and AggregateErrors so the operator sees the real reason, not undici's generic "fetch failed". */
export function describeError(err: unknown): string {
  if (err instanceof AggregateError && err.errors.length > 0) {
    return err.errors.map(describeError).join("; ");
  }
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause !== undefined && cause !== null) return describeError(cause);
    const code = (err as Error & { code?: string }).code;
    return err.message || code || err.name;
  }
  return String(err);
}
