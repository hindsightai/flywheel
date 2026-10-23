import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

const TABS: Record<string, string> = { runs: "runs", timeline: "timeline", audit: "actions" };

/** P9 W7: the activity page became the audit hub; the old address and its tabs keep working. */
export default async function Page({ params, searchParams }: { params: Promise<{ locale: string; slug: string }>; searchParams: Promise<{ tab?: string | string[] }> }) {
  const { locale, slug } = await params;
  const { tab } = await searchParams;
  setRequestLocale(locale);
  const mapped = typeof tab === "string" ? TABS[tab] : undefined;
  redirect({ href: `/c/${slug}/audit${mapped ? `?tab=${mapped}` : ""}`, locale });
}
