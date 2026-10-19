import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { GoalPage } from "@/components/goals/goal-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; goalSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "goals");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, goalSlug } = await params;
  setRequestLocale(locale);
  return <GoalPage goalSlug={goalSlug} />;
}
