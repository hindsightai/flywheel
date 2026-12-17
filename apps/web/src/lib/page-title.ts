import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

/** Tab title from the catalog; the locale layout's title template appends the product name. */
export async function pageTitle(locale: string, namespace: string, key: string): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace });
  return { title: t(key) };
}
