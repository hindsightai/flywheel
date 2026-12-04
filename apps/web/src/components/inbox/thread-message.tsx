"use client";

import { Settings2, UserRound } from "lucide-react";
import { useLocale } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "@hindsight-os/ui";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

export function ThreadMessage({ kind, sender, agentId, team, at, children }: {
  kind: "agent" | "user" | "system";
  sender: string;
  agentId?: string | null | undefined;
  team?: string | null | undefined;
  at: string;
  children: ReactNode;
}) {
  const locale = useLocale();
  const date = new Date(at);
  const timestamp = date.toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
  return (
    <li className={cn("min-w-0 border-t border-border py-5 first:border-t-0", kind === "user" && "bg-muted/45")}>
      <article aria-label={sender} className="grid min-w-0 gap-3 px-3 sm:px-4">
        <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground">
            {kind === "agent" && agentId ? <AgentAvatar id={agentId} name={sender} size="sm" /> :
              kind === "system" ? <Settings2 className="size-4" /> : <UserRound className="size-4" />}
          </span>
          <span className="text-sm font-semibold">{sender}</span>
          {team && <span className="text-xs text-muted-foreground">{team}</span>}
          <time dateTime={at} className="ml-auto text-xs tabular-nums text-muted-foreground">{timestamp}</time>
        </header>
        <div className="grid min-w-0 gap-3 sm:pl-9">{children}</div>
      </article>
    </li>
  );
}
