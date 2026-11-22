/**
 * Memory that learns, Task L3: a person's comment and answer refresh the team's models. Each refresh is an LLM call
 * in Hindsight, so a burst of comments must not make a burst of refreshes.
 *
 * The gate runs at most one refresh per key in each gap. The first call in a gap runs at once. A later call in the
 * same gap waits, and one refresh runs at the end of the gap with the newest call's arguments. Calls that arrive
 * while one waits replace it. The gate lives in the server process, so two server processes gate apart.
 */
export interface RefreshGateDeps<A> {
  gapMs: number;
  run: (args: A) => Promise<void>;
  now?: () => number;
  /** The timer. Tests pass their own. The default timer does not keep the process alive. */
  schedule?: (fn: () => void, ms: number) => void;
}

export interface RefreshGate<A> {
  /** Asks for a refresh for `key`. It resolves when a refresh that runs at once is done, or at once when it waits. */
  request(key: string, args: A): Promise<void>;
}

/** Ten minutes: the most often one team's models refresh after comments and answers. */
export const MODEL_REFRESH_GAP_MS = 10 * 60_000;

export function createRefreshGate<A>(deps: RefreshGateDeps<A>): RefreshGate<A> {
  const now = deps.now ?? Date.now;
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      const timer = setTimeout(fn, ms);
      timer.unref?.();
    });
  const last = new Map<string, number>();
  const waiting = new Map<string, A>();

  return {
    async request(key, args) {
      const at = now();
      const before = last.get(key);
      if (before === undefined || at - before >= deps.gapMs) {
        last.set(key, at);
        await deps.run(args);
        return;
      }
      const hadOne = waiting.has(key);
      waiting.set(key, args);
      if (hadOne) return;
      schedule(() => {
        const next = waiting.get(key);
        waiting.delete(key);
        if (next === undefined) return;
        last.set(key, now());
        void deps.run(next);
      }, before + deps.gapMs - at);
    },
  };
}
