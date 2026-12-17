import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

/** An agent of the team opens on its overview, inside the team. */
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string; teamSlug: string; agentId: string }> }) {
  const { locale, slug, teamSlug, agentId } = await params;
  setRequestLocale(locale);
  redirect({ href: `/c/${slug}/teams/${teamSlug}/agents/${agentId}/overview`, locale });
}
