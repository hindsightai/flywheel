import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { CompanyHome } from "@/components/catalog/company-home";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "catalog", "title");
}

/**
 * The company root.
 *
 * It held the Chief of Staff's conversation, then redirected to the dashboard while the catalog was unbuilt.
 * The catalog is built, so `CompanyHome` reads what the company runs and answers: the catalog when it runs
 * nothing, the team when it runs something.
 */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <CompanyHome />;
}
