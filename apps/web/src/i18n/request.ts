import { getRequestConfig } from "next-intl/server";
import { hasLocale } from "next-intl";
import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  const messages = (await import(`../messages/${locale}.json`)).default;
  // next-intl's own date formatter is unused — every time in this product goes through src/lib/format.ts, which
  // renders an instant in the reader's clock. This stays UTC so that if anything ever does reach for next-intl's
  // formatter on the server it gets a fixed answer rather than the host's accidental zone.
  return { locale, messages, timeZone: "UTC" };
});
