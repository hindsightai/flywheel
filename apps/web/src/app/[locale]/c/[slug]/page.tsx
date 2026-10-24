import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ChiefHome } from "@/components/chief/chief-home";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "chief");
}

/** P10a: the company opens on the Chief. A company without one is sent on to the dashboard by the client. */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ChiefHome />;
}
