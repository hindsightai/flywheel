"use client";

import { TeamWorkCounts } from "@hindsightai/shared";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { apiFetch } from "@/lib/api/client";
import { useMailbox } from "@/lib/api/mailbox";
import { queryKeys } from "@/lib/api/keys";
import { useBusinessFunctions, useTeams, useWaiting } from "@/lib/api/teams";
import { type TeamWork, waitingOnPerson } from "@/lib/team-work";
import { showsGallery } from "@/lib/traits";

export type RailTeam = Pick<TeamWork, "team" | "functions" | "boardCount" | "waiting" | "waitingCount" | "showsGallery"> & {
  workCount: number;
  publishedCount: number;
};

export function useRailTeams(companyId: string) {
  const teams = useTeams(companyId);
  const functions = useBusinessFunctions(companyId);
  const actionCounts = useMailbox(companyId).data?.teamNeedsActionCounts;
  const queue = useWaiting(companyId);
  const counts = useQuery({
    queryKey: queryKeys.teamWorkCounts(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/teams/work-counts`, { schema: TeamWorkCounts, signal }),
    enabled: Boolean(companyId),
    refetchInterval: query => {
      const next = query.state.data?.nextCheckAt;
      return next ? Math.max(1_000, Math.min(2_147_483_647, Date.parse(next) - Date.now())) : false;
    },
  });

  const work = useMemo((): RailTeam[] => {
    const byTeam = new Map(counts.data?.items.map(item => [item.teamId, item]));
    return (teams.data?.items ?? []).map(team => {
      const own = (functions.data?.items ?? []).filter(fn => fn.teamId === team.id);
      const waiting = waitingOnPerson(queue.data, { kind: "team", teamId: team.id, functionIds: new Set(own.map(fn => fn.id)) });
      const count = byTeam.get(team.id);
      return {
        team, functions: own, showsGallery: own.some(showsGallery), waiting: waiting.groups, waitingCount: actionCounts ? actionCounts[team.slug] ?? 0 : waiting.count,
        boardCount: count?.boardCount ?? 0, workCount: count?.workCount ?? 0, publishedCount: count?.publishedCount ?? 0,
      };
    });
  }, [teams.data, functions.data, queue.data, counts.data, actionCounts]);
  return { work, isPending: teams.isPending || functions.isPending };
}
