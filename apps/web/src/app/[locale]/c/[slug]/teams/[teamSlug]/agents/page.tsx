import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { TeamAgentsPage } from "@/components/teams/team-agents-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; teamSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "agents");
}

/** One team's agents. The rail's "All agents" opens it; the organization's list is in the organization settings. */
export default async function Page({ params }: { params: Params }) {
  const { locale, teamSlug } = await params;
  setRequestLocale(locale);
  return <TeamAgentsPage teamSlug={teamSlug} />;
}
