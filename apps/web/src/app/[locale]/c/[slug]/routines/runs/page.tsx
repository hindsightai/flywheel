import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { RoutineRunsPage } from "@/components/routines/routine-runs-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "routines", "viewAllRuns");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <RoutineRunsPage />;
}
