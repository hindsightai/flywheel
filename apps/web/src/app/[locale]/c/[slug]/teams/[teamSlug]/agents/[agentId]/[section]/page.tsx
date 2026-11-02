import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { AgentPage } from "@/components/agents/agent-page";
import { isAgentSection } from "@/components/agents/agent-sections";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; teamSlug: string; agentId: string; section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "agents");
}

/**
 * Task 4: an agent opened from the team menu. UX spec section 4 says the rail inside a team shows the team
 * menu and nothing else, so this page draws no settings nav and the team menu marks the agent's row.
 */
export default async function Page({ params }: { params: Params }) {
  const { locale, teamSlug, agentId, section } = await params;
  setRequestLocale(locale);
  if (!isAgentSection(section)) notFound();
  return <AgentPage agentId={agentId} section={section} teamSlug={teamSlug} />;
}
