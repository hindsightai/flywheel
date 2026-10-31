import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

/** Waiting on a person is the one queue. The old /approvals address opens it. */
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  redirect({ href: `/c/${slug}/waiting`, locale });
}
