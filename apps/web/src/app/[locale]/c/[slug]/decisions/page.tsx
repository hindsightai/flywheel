import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

/** P9 W8: decisions are a tab of the inbox; the old address keeps working. */
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  redirect({ href: `/c/${slug}/inbox?view=decisions`, locale });
}
