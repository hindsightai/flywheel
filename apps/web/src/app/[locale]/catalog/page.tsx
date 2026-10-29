import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { CatalogPage } from "@/components/catalog/catalog-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "catalog", "title");
}

/**
 * The catalog, at the top level and with no rail.
 *
 * `specs/mocks/catalog.html` draws it as a page of its own, so it is not under `/c/{slug}` and it does not
 * render the company shell. `?category=` filters it, so a link to one category opens filtered.
 */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <CatalogPage />;
}
