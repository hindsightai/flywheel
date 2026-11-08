"use client";

import Image from "next/image";
import { useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { Actor } from "@hindsight-os/shared";
import { Avatar, cn } from "@hindsight-os/ui";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { useTeams } from "@/lib/api/teams";

/**
 * The team of each agent, by agent id, for a screen that shows more than one team.
 *
 * An agent is named by its role, so two teams can each hold a "Writer". The team tells them apart. In an
 * organization with one team the map is empty, because the team adds nothing.
 */
function useTeamOfAgent(companyId: string, enabled: boolean): ReadonlyMap<string, string> {
  const teams = useTeams(companyId, { enabled });
  return useMemo(() => {
    const items = teams.data?.items ?? [];
    const teamOf = new Map<string, string>();
    if (items.length < 2) return teamOf;
    for (const team of items) for (const id of team.agentIds) teamOf.set(id, team.name);
    return teamOf;
  }, [teams.data]);
}

/**
 * The one label for an agent on every screen: its name, and its team after it where the screen does not show it.
 *
 * Pass `withTeam` on a screen that shows the work of more than one team, such as the overview or the log. A
 * team's own pages leave it out, because the page header names the team once. `name` is what the row already
 * carries; the cached agent list wins, so a renamed agent reads its new name.
 */
export function useAgentLabel(companyId: string, options: { withTeam?: boolean | undefined } = {}) {
  const t = useTranslations("tasks");
  const agents = useAgents(companyId);
  const teamOf = useTeamOfAgent(companyId, options.withTeam ?? false);
  return useCallback(
    (agent: { id: string; name?: string | null | undefined }): string | null => {
      const name = agents.data?.find((candidate) => candidate.id === agent.id)?.name ?? agent.name ?? null;
      if (!name) return null;
      const team = options.withTeam ? teamOf.get(agent.id) : undefined;
      return team ? t("agentOfTeam", { agent: name, team }) : name;
    },
    [agents.data, teamOf, options.withTeam, t],
  );
}

/**
 * Names for the spec §5 actor pattern: agents through `useAgentLabel`, the person from /me (local mode has one).
 * The system actor is the product. It reads as the product's name.
 */
export function useActorLabel(companyId: string, options: { withTeam?: boolean | undefined } = {}) {
  const t = useTranslations("tasks");
  const agentLabel = useAgentLabel(companyId, options);
  const me = useMe();
  return useCallback(
    (actor: Actor | null): string | null => {
      if (!actor) return null;
      if (actor.kind === "agent") return agentLabel({ id: actor.id }) ?? t("unknownAgent");
      if (actor.kind === "system") return t("system");
      return me.data?.user.id === actor.id ? me.data.user.displayName : t("someone");
    },
    [agentLabel, me.data, t],
  );
}

type MarkSize = "xs" | "sm" | "md" | "lg";

const MARK_SIZES: Record<MarkSize, string> = { xs: "size-5", sm: "size-6", md: "size-8", lg: "size-10" };

/** The product's own mark, for text the product wrote. It has the size of an Avatar, so a row keeps its height. */
export function SystemMark({ size = "xs", className }: { size?: MarkSize | undefined; className?: string | undefined }) {
  return <Image src="/hindsight-mark.svg" alt="" aria-hidden width={40} height={40} unoptimized data-testid="system-mark" className={cn(MARK_SIZES[size], "shrink-0 rounded-full", className)} />;
}

/** P9 rule 5: an agent is its character, a person is an Avatar (initials in a circle). */
export function ActorMark({ actor, name, size = "xs", className }: { actor: Actor; name: string; size?: MarkSize | undefined; className?: string | undefined }) {
  if (actor.kind === "agent") return <AgentAvatar id={actor.id} name={name} size={size} className={className} />;
  if (actor.kind === "system") return <SystemMark size={size} className={className} />;
  return <Avatar name={name} size={size} className={className} />;
}

/**
 * `slug` makes an agent's name a link to that agent. Opt in, because this chip is also drawn inside rows that
 * are themselves one link, and a link inside a link is not a thing a browser can render.
 *
 * The Boss: "Site wide, references to issues aren't linked so the site navigation is completely broken." On the
 * projects table the key and the name were links and the Lead was plain text, so the one page that maps work to
 * people could not reach a person.
 */
export function ActorChip({ actor, companyId, size = "xs", slug, withTeam }: { actor: Actor | null; companyId: string; size?: "xs" | "sm" | undefined; slug?: string | undefined; withTeam?: boolean | undefined }) {
  const t = useTranslations("tasks");
  const label = useActorLabel(companyId, { withTeam });
  const name = label(actor);
  if (!actor || !name) return <span className="text-[13px] text-muted-foreground">{t("unassigned")}</span>;
  const body = (
    <>
      <ActorMark actor={actor} name={name} size={size} />
      <span className="truncate">{name}</span>
    </>
  );
  if (slug && actor.kind === "agent") {
    return (
      <Link href={`/c/${slug}/agents/${actor.id}`} className="inline-flex min-w-0 items-center gap-1.5 text-[13px] hover:underline">
        {body}
      </Link>
    );
  }
  return <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px]">{body}</span>;
}
