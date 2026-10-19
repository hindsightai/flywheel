"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import type { Actor } from "@hindsight-os/shared";
import { Avatar } from "@hindsight-os/ui";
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

export function ActorChip({ actor, companyId, size = "xs" }: { actor: Actor | null; companyId: string; size?: "xs" | "sm" | undefined }) {
  const t = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const name = label(actor);
  if (!name) return <span className="text-[13px] text-muted-foreground">{t("unassigned")}</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px]">
      <Avatar name={name} size={size} />
      <span className="truncate">{name}</span>
    </span>
  );
}
