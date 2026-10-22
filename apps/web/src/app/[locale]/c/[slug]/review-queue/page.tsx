import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ReviewQueuePage } from "@/components/cases/review-queue-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "reviewQueue", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ReviewQueuePage />;
}
