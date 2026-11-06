"use client";

import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { useTeamWork } from "@/lib/team-work";
import { teamHref } from "@/components/nav-items";
import { waitingHref } from "@/components/teams/waiting-card";

/**
 * What follows a decision: a confirmation, then the next request of the team. With none left, the person goes to the
 * team's page. A task under no team goes to Waiting on you.
 */
export function useAfterDecision(companyId: string, slug: string, businessFunctionId: string | null) {
  const { work, queue } = useTeamWork(companyId);
  const router = useRouter();
  return (decidedRequestId: string, confirmation: string) => {
    toast.success(confirmation);
    const team = work.find((candidate) => candidate.functions.some((fn) => fn.id === businessFunctionId));
    const groups = team ? team.waiting : (queue?.groups ?? []);
    const next = groups
      .flatMap((group) => group.questions)
      .filter((question) => question.id !== decidedRequestId)
      .sort((a, b) => a.since.localeCompare(b.since))[0];
    router.push(next ? waitingHref(slug, next) : team ? teamHref(slug, team.team.slug) : `/c/${slug}/waiting`);
  };
}
