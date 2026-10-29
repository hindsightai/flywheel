import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { SolutionCatalog } from "@/components/catalog/solution-catalog";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "catalog", "title");
}

/** The catalog. `?category=` filters it, so a link to one category opens filtered. */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SolutionCatalog />;
}
