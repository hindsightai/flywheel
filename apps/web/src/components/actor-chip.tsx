"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { Actor } from "@hindsight-os/shared";
import { Avatar, Identity } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";

/** Names for the spec §5 actor pattern: agents from the cached company list, the person from /me (local mode has one). */
export function useActorLabel(companyId: string) {
  const t = useTranslations("tasks");
  const agents = useAgents(companyId);
  const me = useMe();
  return useCallback(
    (actor: Actor | null): string | null => {
      if (!actor) return null;
      if (actor.kind === "agent") return agents.data?.find((candidate) => candidate.id === actor.id)?.name ?? t("unknownAgent");
      return me.data?.user.id === actor.id ? me.data.user.displayName : t("someone");
    },
    [agents.data, me.data, t],
  );
}

type MarkSize = "xs" | "sm" | "md" | "lg";

/** P9 rule 5: an agent is an Identity (a face on its palette), a person is an Avatar (initials in a circle). */
export function ActorMark({ actor, name, size = "xs", className }: { actor: Actor; name: string; size?: MarkSize | undefined; className?: string | undefined }) {
  if (actor.kind === "agent") return <Identity id={actor.id} name={name} size={size} className={className} />;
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
export function ActorChip({ actor, companyId, size = "xs", slug }: { actor: Actor | null; companyId: string; size?: "xs" | "sm" | undefined; slug?: string | undefined }) {
  const t = useTranslations("tasks");
  const label = useActorLabel(companyId);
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
