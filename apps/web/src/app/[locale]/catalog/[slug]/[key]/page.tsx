import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { SolutionDetail } from "@/components/catalog/solution-detail";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; key: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "catalog", "title");
}

/** One solution, before anybody builds it. A page of its own, like the catalog it came from. */
export default async function Page({ params }: { params: Params }) {
  const { locale, slug, key } = await params;
  setRequestLocale(locale);
  return <SolutionDetail organizationSlug={slug} solutionKey={key} />;
}
