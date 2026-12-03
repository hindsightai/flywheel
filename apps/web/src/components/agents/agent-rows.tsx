"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { isNeedsYou, leadFirst, type Agent, type Team } from "@hindsight-os/shared";
import { Badge, RelativeTime, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useHarnesses } from "@/lib/api/harnesses";
import { useTeams } from "@/lib/api/teams";
import { useAgentLabel } from "@/components/actor-chip";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { BlockedPill } from "@/components/inbox/blocked-pill";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { agentPageHref } from "@/components/nav-items";

/**
 * What this agent runs on: the model first, then what runs it.
 *
 * With no model chosen the line used to read "Claude" or "Codex" alone, which the Boss reads as the model — the
 * agents page then named a harness where he was looking for a model, and two agents on different models looked
 * identical. It says the CLI's default is in use instead, which is the true answer and is also the thing to fix.
 */
export function harnessLine(agent: Agent, labels: ReadonlyMap<string, string>, defaultModel = "the CLI's default model"): string | null {
  if (!agent.harness) return null;
  const label = labels.get(agent.harness.kind) ?? agent.harness.kind;
  const model = agent.harness.config["model"];
  return typeof model === "string" && model ? `${model} · ${label}` : `${defaultModel} · ${label}`;
}

/**
 * P9 W5: one row per agent: its mark, its name with its role under it, what runs it in mono, when it last ran,
 * its status, and a pill when it is stopped (the sentence is the row's title and lives on the agent). The whole
 * row is the link.
 */
function AgentRow({ agent, href, manager, labels, lead, actions }: { agent: Agent; href: string; manager: Agent | undefined; labels: ReadonlyMap<string, string>; lead: boolean; actions?: ReactNode }) {
  const t = useTranslations("agents");
  const agentLabel = useAgentLabel(agent.companyId);
  const name = agentLabel(agent) ?? agent.name;
  const line = harnessLine(agent, labels, t("defaultModel"));
  return (
    <li className={actions ? "flex flex-col sm:flex-row sm:items-center" : "flex items-center"}>
      <Link
        href={href}
        title={agent.runtime.blockedReason ? renderBlockedSentence(agent.runtime.blockedReason) : undefined}
        className="flex h-14 min-w-0 flex-1 items-center gap-3 px-3 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
      >
        <AgentAvatar id={agent.id} name={agent.name} size="md" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-foreground">{name}</span>
            {lead ? <Badge variant="neutral" className="shrink-0 px-1.5">{t("lead")}</Badge> : null}
          </span>
          {/*
           * What this agent is holding, when it is holding something.
           *
           * The row said name, role, harness and idle time, and could not answer "who is on what", which
           * is the question a list of the team exists to answer. When nobody is holding anything the row
           * falls back to who they are, which is the next most useful thing.
           */}
          {agent.working ? (
            <span className="truncate text-[12px] text-muted-foreground" data-testid="agent-working">
              <span className="font-mono">{agent.working.identifier}</span> {agent.working.title}
            </span>
          ) : (
            <span className="truncate text-[12px] text-muted-foreground">
              {/*
               * One role label. "Product manager · Analyst" named the hire preset beside the role the agent was
               * hired for, and the person reads the second one.
               */}
              {agent.title}
              {manager ? ` · ${t("rows.reportsTo", { name: agentLabel(manager) ?? manager.name })}` : ""}
            </span>
          )}
        </span>
        <span className="hidden w-[220px] shrink-0 truncate font-mono text-[11px] text-muted-foreground md:block">{line ?? t("rows.noHarness")}</span>
        {/*
         * The same figure meant two opposite things. While a run is going it is how long the run has been
         * going; while nothing runs it is how long since the last one. Nothing on the row said which.
         */}
        <span className="hidden w-14 shrink-0 text-right text-[11px] text-muted-foreground sm:block" title={t(agent.runtime.runningRuns > 0 ? "rows.runningFor" : "rows.lastRun")}>
          {agent.runtime.lastRunAt ? <RelativeTime at={agent.runtime.lastRunAt} /> : "—"}
        </span>
        {/*
         * An agent with no shell cannot download, hash or build anything, and the harness name does not
         * say so. Two companies stopped on a task given to an agent that could never do it.
         */}
        {agent.harness && !agent.abilities.runsCommands ? (
          <Badge variant="outline" data-testid="agent-no-shell" title={t("rows.noShellMeans")}>
            {t("rows.noShell")}
          </Badge>
        ) : null}
        {/*
         * Every row read "Active", "Waiting" and "stopped 2h" at once: three words for one state, two of
         * them saying the opposite of the third. An agent that is simply out of work is not stopped, and
         * the column beside this already says when it last ran. Only a stall a person must clear is shown.
         */}
        {agent.runtime.blockedReason && isNeedsYou(agent.runtime.blockedReason) ? <BlockedPill reason={agent.runtime.blockedReason} /> : null}
        {/* Working now, against merely switched on: the badge says which. A second "Working" badge beside it said it twice. */}
        <AgentStatusBadge status={agent.status} runtime={agent.runtime} working={agent.runtime.runningRuns > 0} />
      </Link>
      {/* Beside the link, never in it: a control inside a link is a thing a browser cannot render. */}
      {/* On a wide screen a fixed least width keeps the columns in line. On a phone the controls take their own line. */}
      {actions ? <div className="flex shrink-0 items-center justify-end gap-1 px-3 pb-2 sm:min-w-[184px] sm:pb-0 sm:pl-0">{actions}</div> : null}
    </li>
  );
}

/**
 * Task 3.2: the agents, one list per team, with the team's name once above its list.
 *
 * An agent is named by its role, so two teams can each hold a "Writer". The group says which team a row is
 * in, so no row repeats it. An agent no team holds goes in a last group. With no team at all the page is one
 * list, as it was.
 */
export function AgentRows({ agents, slug, companyId, grouped = true, actions }: { agents: Agent[]; slug: string; companyId: string; grouped?: boolean; actions?: ((agent: Agent) => ReactNode) | undefined }) {
  const t = useTranslations("agents");
  const harnesses = useHarnesses(companyId);
  const teams = useTeams(companyId);
  const labels = new Map((harnesses.data?.items ?? []).map((h) => [h.kind, h.label]));
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const leads = new Set((teams.data?.items ?? []).map((team) => team.leadAgentId));
  const list = (label: string, members: Agent[]) => (
    <ul role="list" aria-label={label} className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
      {members.map((agent) => (
        <AgentRow key={agent.id} agent={agent} href={agentPageHref(slug, agent.id, teams.data?.items ?? [])} labels={labels} lead={leads.has(agent.id)} manager={agent.reportsToAgentId ? byId.get(agent.reportsToAgentId) : undefined} actions={actions?.(agent)} />
      ))}
    </ul>
  );
  const groups = groupByTeam(agents, teams.data?.items ?? []);
  if (!grouped || groups.length === 0) return list(t("title"), agents);
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group) => {
        const heading = group.name ?? t("rows.noTeam");
        return (
          <section key={group.key} className="flex flex-col gap-2">
            <SectionLabel count={group.agents.length}>{heading}</SectionLabel>
            {list(heading, group.agents)}
          </section>
        );
      })}
    </div>
  );
}

/** One group per team that holds a shown agent, in the teams' order, then the agents no team holds. Empty with no team. */
export function groupByTeam(agents: readonly Agent[], teams: readonly Team[]): { key: string; name: string | null; agents: Agent[] }[] {
  if (teams.length === 0) return [];
  const placed = new Set<string>();
  const groups: { key: string; name: string | null; agents: Agent[] }[] = [];
  for (const team of teams) {
    const members = leadFirst(
      agents.filter((agent) => team.agentIds.includes(agent.id) && !placed.has(agent.id)),
      team.leadAgentId,
      (agent) => agent.id,
    );
    for (const agent of members) placed.add(agent.id);
    if (members.length > 0) groups.push({ key: team.id, name: team.name, agents: members });
  }
  const rest = agents.filter((agent) => !placed.has(agent.id));
  if (rest.length > 0) groups.push({ key: "no-team", name: null, agents: rest });
  return groups;
}
