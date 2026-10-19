import { DEFAULT_HEARTBEAT_POLICY, HeartbeatPolicy } from "@hindsight-os/shared";
export { utcDayWindow } from "../db/dates";

/** Stored JSON may predate a field or carry garbage; a row never fails to load because of its policy. */
export function parseHeartbeatPolicy(raw: unknown): HeartbeatPolicy {
  const parsed = HeartbeatPolicy.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { ...DEFAULT_HEARTBEAT_POLICY };
}

/** Paperclip derives the next timer from lastHeartbeatAt + intervalSec (no stored next); first check-in counts from createdAt. */
export function nextCheckIn(policy: HeartbeatPolicy, lastCheckInAt: Date | null, createdAt: Date): string | null {
  if (!policy.enabled || policy.intervalSec <= 0) return null;
  const base = lastCheckInAt ?? createdAt;
  return new Date(base.getTime() + policy.intervalSec * 1000).toISOString();
}

export function isTimerDue(policy: HeartbeatPolicy, lastCheckInAt: Date | null, createdAt: Date, now: Date): boolean {
  const next = nextCheckIn(policy, lastCheckInAt, createdAt);
  return next !== null && new Date(next).getTime() <= now.getTime();
}
