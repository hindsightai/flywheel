import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { CatalogPage } from "@/components/catalog/catalog-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "catalog", "title");
}

/**
 * The catalog: a page of its own, with no rail, for one organization.
 *
 * Top level and not under `/c/{slug}`, because that path carries the company shell and this screen has none.
 * The organization is in the path all the same: which teams exist and where a connection is made are both
 * answers about one organization, and reading "the first one" answered about the wrong one.
 */
export default async function Page({ params }: { params: Params }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  return <CatalogPage organizationSlug={slug} />;
}
