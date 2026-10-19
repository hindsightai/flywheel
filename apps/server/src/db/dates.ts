/** Paperclip counts daily caps per UTC day (`currentUtcDayWindow`, queue.ts:433-457). */
export function utcDayWindow(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return { start, end };
}
