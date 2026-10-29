import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ReviewDeliverablePage } from "@/components/review/review-deliverable-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; caseId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "review", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, caseId } = await params;
  setRequestLocale(locale);
  return <ReviewDeliverablePage caseId={caseId} />;
}
