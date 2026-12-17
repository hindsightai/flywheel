import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

/** P9 W1: this page moved into the settings area; the old address keeps working. */
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  redirect({ href: `/c/${slug}/settings/environments`, locale });
}
