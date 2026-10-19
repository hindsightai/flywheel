// UTC on purpose: src/i18n/request.ts pins next-intl to UTC so server and client agree; this helper follows it.
const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}
