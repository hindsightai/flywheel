// UTC on purpose: src/i18n/request.ts pins next-intl to UTC so server and client agree; this helper follows it.
const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

const dateOnly = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** A `CalendarDate` (`YYYY-MM-DD`, no zone) rendered as "Nov 1, 2026". */
export function formatDate(calendarDate: string): string {
  return dateOnly.format(new Date(`${calendarDate}T00:00:00Z`));
}
