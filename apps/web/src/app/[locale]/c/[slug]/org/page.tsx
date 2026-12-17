import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

/** P9 W5: the org chart is a view of the agents page; the old address keeps working. */
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  redirect({ href: `/c/${slug}/agents?view=chart`, locale });
}
