"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useTeams } from "@/lib/api/teams";
import { useCompany } from "@/components/company-context";
import { moveTeamPath } from "@/components/nav-items";

/**
 * Every page of a team goes through this. A link to an old slug of the team opens the same page at the team's
 * current slug, so a saved link still works after the boss changes the slug.
 *
 * A slug no team holds now or held before falls through to the page, which says there is no such team.
 */
export function TeamAddress({ teamSlug, children }: { teamSlug: string; children: React.ReactNode }) {
  const company = useCompany();
  const teams = useTeams(company.id);
  const pathname = usePathname();
  const router = useRouter();
  const items = teams.data?.items ?? [];
  const moved = items.some((team) => team.slug === teamSlug) ? null : (items.find((team) => team.previousSlugs.includes(teamSlug)) ?? null);
  const target = moved ? moveTeamPath(company.slug, pathname, moved.slug) : null;

  useEffect(() => {
    if (target === null) return;
    // The query and the anchor go along, so a link to one item on the old address opens that item.
    router.replace(`${target}${window.location.search}${window.location.hash}`);
  }, [router, target]);

  return target === null ? children : null;
}
