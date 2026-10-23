import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { AGENT_SECTIONS, AgentPage, type AgentSection } from "@/components/agents/agent-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; agentId: string; section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "agents");
}

/** P9 W5: each section of an agent is an address, so "look at its runs" is a link somebody can send. */
export default async function Page({ params }: { params: Params }) {
  const { locale, agentId, section } = await params;
  setRequestLocale(locale);
  if (!AGENT_SECTIONS.includes(section as AgentSection)) notFound();
  return <AgentPage agentId={agentId} section={section as AgentSection} />;
}
