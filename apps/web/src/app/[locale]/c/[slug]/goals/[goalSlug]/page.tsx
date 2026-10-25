import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ObjectivePage } from "@/components/goals/objective-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; goalSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "goals");
}

/** P10c R33: the one route that renders an objective, and it renders the whole structure (spec §8.1). */
export default async function Page({ params }: { params: Params }) {
  const { locale, goalSlug } = await params;
  setRequestLocale(locale);
  return <ObjectivePage goalSlug={goalSlug} />;
}
