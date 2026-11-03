import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { RunPage } from "@/components/runs/run-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; teamSlug: string; agentId: string; runId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "runs", "transcript");
}

/** A run opened from an agent inside the team. The path stays inside the team, so the rail keeps the team open. */
export default async function Page({ params }: { params: Params }) {
  const { locale, teamSlug, agentId, runId } = await params;
  setRequestLocale(locale);
  return <RunPage agentId={agentId} runId={runId} teamSlug={teamSlug} />;
}
