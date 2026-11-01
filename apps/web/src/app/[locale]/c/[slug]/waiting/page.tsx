import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { WaitingPage } from "@/components/teams/waiting-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "waiting", "title");
}

/** Waiting on you: the whole organization's list, which the second row of the rail opens. */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <WaitingPage />;
}
