import { Actor, type TaskActivity } from "@hindsight-os/shared";

/** Typed readers over `TaskActivity.data` (`Record<string, unknown>`); each returns null when the value is not what the kind promises. */
export function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

export function asActor(value: unknown): Actor | null {
  const parsed = Actor.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `{ before, after }` as the phase 3 service writes them for status, priority, assignee, parent, and project changes. */
export function activityChange(activity: TaskActivity): { before: unknown; after: unknown } {
  return { before: activity.data.before, after: activity.data.after };
}
