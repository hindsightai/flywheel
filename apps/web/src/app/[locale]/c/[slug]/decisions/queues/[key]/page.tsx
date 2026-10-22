import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { DecisionQueuePage } from "@/components/decisions/decision-queue-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; key: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "decisions", "queues.title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, key } = await params;
  setRequestLocale(locale);
  return <DecisionQueuePage queueKey={decodeURIComponent(key)} />;
}
