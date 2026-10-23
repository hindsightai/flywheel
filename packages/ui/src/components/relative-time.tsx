"use client";

import * as React from "react";
import { cn } from "../lib/utils";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const shortDateYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const absolute = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

/**
 * P9 rule 1: lists show time relative to now. "now" under a minute; minutes, hours and days as a number and one
 * letter; past a week, the short date, with the year only once it differs. The absolute instant goes in `title`.
 */
export function formatRelative(iso: string | Date, now: number | Date = Date.now()): string {
  const then = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  const at = typeof now === "number" ? now : now.getTime();
  const diff = at - then;
  if (!Number.isFinite(diff)) return "";
  const abs = Math.abs(diff);
  if (abs < MINUTE) return "now";
  if (abs < HOUR) return `${Math.floor(abs / MINUTE)}m`;
  if (abs < DAY) return `${Math.floor(abs / HOUR)}h`;
  if (abs < 7 * DAY) return `${Math.floor(abs / DAY)}d`;
  const date = new Date(then);
  return date.getFullYear() === new Date(at).getFullYear() ? shortDate.format(date) : shortDateYear.format(date);
}

export function formatAbsolute(iso: string | Date): string {
  return absolute.format(typeof iso === "string" ? new Date(iso) : iso);
}

// One ticker for every RelativeTime on the page: 200 rows is one interval, not 200.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!timer) timer = setInterval(() => listeners.forEach((l) => l()), MINUTE);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}
function useMinuteTick(): number {
  return React.useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / MINUTE),
    () => 0,
  );
}

export interface RelativeTimeProps extends Omit<React.TimeHTMLAttributes<HTMLTimeElement>, "dateTime"> {
  at: string;
  /** Text before the value, e.g. "stopped" → "stopped 21m". */
  prefix?: string;
  /** Appends "ago" to a relative value (never to a date). */
  ago?: boolean;
}

export function RelativeTime({ at, prefix, ago = false, className, ...props }: RelativeTimeProps) {
  const tick = useMinuteTick();
  // The tick is only here to re-render; the value is read from the clock so the first paint is right too.
  void tick;
  const value = formatRelative(at);
  const relative = /^\d+[mhd]$/.test(value);
  const text = `${prefix ? `${prefix} ` : ""}${value}${ago && relative ? " ago" : ""}`;
  return (
    <time dateTime={at} title={formatAbsolute(at)} className={cn("whitespace-nowrap tabular-nums", className)} {...props}>
      {text}
    </time>
  );
}
