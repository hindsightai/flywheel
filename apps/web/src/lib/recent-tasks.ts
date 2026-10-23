import { useSyncExternalStore } from "react";

export interface RecentTask {
  identifier: string;
  title: string;
}

const LIMIT = 5;
const listeners = new Set<() => void>();
const cache = new Map<string, RecentTask[]>();

const key = (companyId: string) => `hos-recent:${companyId}`;

function read(companyId: string): RecentTask[] {
  const cached = cache.get(companyId);
  if (cached) return cached;
  let value: RecentTask[] = [];
  try {
    const raw = localStorage.getItem(key(companyId));
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) value = parsed.filter((item): item is RecentTask => typeof item?.identifier === "string" && typeof item?.title === "string");
    }
  } catch {}
  cache.set(companyId, value);
  return value;
}

const EMPTY: RecentTask[] = [];

/** The task page calls this on mount: the task moves to the front, the list stays five long. */
export function rememberRecentTask(companyId: string, task: RecentTask): void {
  const next = [task, ...read(companyId).filter((item) => item.identifier !== task.identifier)].slice(0, LIMIT);
  cache.set(companyId, next);
  try {
    localStorage.setItem(key(companyId), JSON.stringify(next));
  } catch {}
  listeners.forEach((fn) => fn());
}

export function forgetRecentTask(companyId: string, identifier: string): void {
  const next = read(companyId).filter((item) => item.identifier !== identifier);
  cache.set(companyId, next);
  try {
    localStorage.setItem(key(companyId), JSON.stringify(next));
  } catch {}
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith("hos-recent:")) {
      cache.clear();
      fn();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** The viewer's last five opened tasks in this company; empty on the server and until the first read. */
export function useRecentTasks(companyId: string | null): RecentTask[] {
  return useSyncExternalStore(
    subscribe,
    () => (companyId ? read(companyId) : EMPTY),
    () => EMPTY,
  );
}

/** Tests only. */
export function resetRecentTasksCache(): void {
  cache.clear();
}
