import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { LearningsPage } from "@/components/learnings/learnings-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "learnings", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <LearningsPage />;
}
