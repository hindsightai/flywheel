import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ReviewDeliverablePage } from "@/components/review/review-deliverable-page";
import { pageTitle } from "@/lib/page-title";

/** `taskId` is the task's identifier, such as MEDA-387, or its id. */
type Params = Promise<{ locale: string; slug: string; taskId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "review", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, taskId } = await params;
  setRequestLocale(locale);
  return <ReviewDeliverablePage taskId={decodeURIComponent(taskId)} />;
}
