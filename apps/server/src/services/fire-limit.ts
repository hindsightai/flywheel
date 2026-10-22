/**
 * How often one public address may be fired.
 *
 * In memory, and deliberately so: this instance is one process, the limit protects *this* process, and a
 * counter in Postgres would mean a write on every refused request — which is the request pattern an abusive
 * caller produces, so the defence would amplify the attack it exists to stop.
 *
 * A fixed window rather than a sliding one. The question it has to answer is "has this address been hit more
 * than N times in the last minute", and the error a fixed window makes — up to 2N across a window boundary —
 * is irrelevant at the limits this uses, where a sliding window's per-request bookkeeping is not.
 */
export interface FireLimitOptions {
  /** Fires allowed per window, per address. */
  limit: number;
  windowMs: number;
  now?: () => number;
}

export interface FireLimiter {
  /** True when this fire is allowed. Counts the attempt either way: a refused flood must not reset itself. */
  take(key: string): boolean;
  /** Entries whose window has passed, dropped. Called by the sweep so the map cannot grow without bound. */
  prune(): void;
}

export function createFireLimiter(options: FireLimitOptions): FireLimiter {
  const now = options.now ?? (() => Date.now());
  const windows = new Map<string, { startedAt: number; count: number }>();
  return {
    take(key) {
      const at = now();
      const current = windows.get(key);
      if (!current || at - current.startedAt >= options.windowMs) {
        windows.set(key, { startedAt: at, count: 1 });
        return true;
      }
      current.count += 1;
      return current.count <= options.limit;
    },
    prune() {
      const at = now();
      for (const [key, window] of windows) if (at - window.startedAt >= options.windowMs) windows.delete(key);
    },
  };
}
