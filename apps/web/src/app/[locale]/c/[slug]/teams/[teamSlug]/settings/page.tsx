import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

/** Team settings open on their first page. */
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string; teamSlug: string }> }) {
  const { locale, slug, teamSlug } = await params;
  setRequestLocale(locale);
  redirect({ href: `/c/${slug}/teams/${teamSlug}/settings/general`, locale });
}
