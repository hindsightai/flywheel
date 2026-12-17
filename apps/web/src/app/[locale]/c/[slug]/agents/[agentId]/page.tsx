import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

/** An agent opens on its overview. */
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string; agentId: string }> }) {
  const { locale, slug, agentId } = await params;
  setRequestLocale(locale);
  redirect({ href: `/c/${slug}/agents/${agentId}/overview`, locale });
}
