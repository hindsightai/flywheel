import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { WorkBoardPage } from "@/components/teams/work-board-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; teamSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "workBoard", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, teamSlug } = await params;
  setRequestLocale(locale);
  return <WorkBoardPage teamSlug={teamSlug} />;
}
