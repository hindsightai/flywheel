import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { PlanPage } from "@/components/business-functions/plan-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; functionSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "plan", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, functionSlug } = await params;
  setRequestLocale(locale);
  return <PlanPage functionSlug={functionSlug} />;
}
