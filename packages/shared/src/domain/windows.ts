export type WindowKind = "day" | "week" | "month";

export interface Window {
  start: Date;
  end: Date;
}

/** UTC calendar windows: the day, the ISO week (Monday 00:00), or the month containing `now`. Half-open [start, end). */
export function utcWindow(kind: WindowKind, now: Date): Window {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (kind === "day") return { start: new Date(Date.UTC(y, m, d)), end: new Date(Date.UTC(y, m, d + 1)) };
  if (kind === "week") {
    const sinceMonday = (now.getUTCDay() + 6) % 7;
    return { start: new Date(Date.UTC(y, m, d - sinceMonday)), end: new Date(Date.UTC(y, m, d - sinceMonday + 7)) };
  }
  return { start: new Date(Date.UTC(y, m, 1)), end: new Date(Date.UTC(y, m + 1, 1)) };
}
