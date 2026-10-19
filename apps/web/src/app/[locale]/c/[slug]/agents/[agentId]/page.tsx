import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { AgentPage } from "@/components/agents/agent-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; agentId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "agents");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, agentId } = await params;
  setRequestLocale(locale);
  return <AgentPage agentId={agentId} />;
}
