// UTC on purpose: src/i18n/request.ts pins next-intl to UTC so server and client agree; this helper follows it.
const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

// The one money formatter. The API carries cents and never a formatted amount, so every "$10.00" in the product
// comes from here and the locale is pinned in exactly one place, as the date formats above are.
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Integer or fractional cents as "$10.00". Fractions of a cent are rounded for display only; the ledger keeps them. */
export function formatMoney(cents: number): string {
  return money.format(cents / 100);
}

const dateOnly = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** A `CalendarDate` (`YYYY-MM-DD`, no zone) rendered as "Nov 1, 2026". */
export function formatDate(calendarDate: string): string {
  return dateOnly.format(new Date(`${calendarDate}T00:00:00Z`));
}
