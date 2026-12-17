"use client";

import { useEffect } from "react";
import { useRouter } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";

/**
 * What the organization root shows.
 *
 * An organization with two teams or more opens on the organization overview, which shows every team. One that runs
 * something with one team opens on that team. One that runs nothing opens the catalog, which is a page of its own,
 * so this sends the person there rather than drawing it inside the rail.
 *
 * The data decides, so nothing stores whether an organization has been set up. The old product kept a stage on
 * the row and a wizard that read it, and somebody who left halfway came back to a screen that had decided
 * something about them.
 */
export function CompanyHome() {
  const organization = useCompany();
  const router = useRouter();
  const functions = useBusinessFunctions(organization.id);
  const teams = useTeams(organization.id);

  const items = functions.data?.items;
  const firstTeamId = items && items.length > 0 ? items[0]?.teamId : undefined;
  const firstTeamSlug = firstTeamId ? teams.data?.items.find((team) => team.id === firstTeamId)?.slug : undefined;
  const severalTeams = (teams.data?.items.length ?? 0) >= 2;
  // The team count decides between the overview and one team, so the teams must be in. An error falls back to one team.
  const settled = items !== undefined && (teams.data !== undefined || teams.isError);

  useEffect(() => {
    if (!settled) return;
    if (severalTeams) router.replace(`/c/${organization.slug}/overview`);
    else if (firstTeamSlug) router.replace(`/c/${organization.slug}/teams/${firstTeamSlug}`);
    // Nothing running, or a function whose team cannot be named: the catalog is the screen that gets a person moving.
    // The catalog carries the slug. The bare route lands in the install's first organization, which is the wrong one here.
    else router.replace(`/catalog/${organization.slug}`);
  }, [settled, severalTeams, firstTeamSlug, organization.slug, router]);

  return <div className="p-6 text-sm text-muted" aria-busy="true" />;
}
