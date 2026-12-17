import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { TeamSettings } from "@/components/teams/team-settings";
import { isTeamSettingsPage } from "@/components/teams/team-settings-pages";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; teamSlug: string; section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, section } = await params;
  return pageTitle(locale, "teamSettings", isTeamSettingsPage(section) ? `pageTitles.${section}` : "pageTitles.general");
}

/** One page of a team's settings. Each section is its own address, so the menu shows where the person is. */
export default async function Page({ params }: { params: Params }) {
  const { locale, teamSlug, section } = await params;
  setRequestLocale(locale);
  if (!isTeamSettingsPage(section)) notFound();
  return <TeamSettings teamSlug={teamSlug} section={section} />;
}
