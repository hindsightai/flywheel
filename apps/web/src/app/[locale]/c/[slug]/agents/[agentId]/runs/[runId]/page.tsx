import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { RunPage } from "@/components/runs/run-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; agentId: string; runId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "runs", "transcript");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, agentId, runId } = await params;
  setRequestLocale(locale);
  return <RunPage agentId={agentId} runId={runId} />;
}
