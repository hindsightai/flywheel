import { setRequestLocale } from "next-intl/server";
import { TeamAddress } from "@/components/teams/team-address";

/** A link to an old slug of the team opens the same page at the team's current slug. */
export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string; teamSlug: string }> }) {
  const { locale, teamSlug } = await params;
  setRequestLocale(locale);
  return <TeamAddress teamSlug={teamSlug}>{children}</TeamAddress>;
}
