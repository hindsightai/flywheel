"use client";

import { useTranslations } from "next-intl";
import { isNeedsYou, type Agent } from "@hindsight-os/shared";
import { Badge, Identity, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useHarnesses } from "@/lib/api/harnesses";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { BlockedPill } from "@/components/inbox/blocked-pill";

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
 * P9 W5: one row per agent — its mark, its name with role and title under it, what runs it in mono, when it last
 * ran, its status, and a pill when it is stopped (the sentence is the row's title and lives on the agent). The whole
 * row is the link.
 */
export function AgentRows({ agents, slug, companyId }: { agents: Agent[]; slug: string; companyId: string }) {
  const t = useTranslations("agents");
  const tr = useTranslations("agents.roles");
  const harnesses = useHarnesses(companyId);
  const labels = new Map((harnesses.data?.items ?? []).map((h) => [h.kind, h.label]));
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  return (
    <ul role="list" aria-label={t("title")} className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
      {agents.map((agent) => {
        const manager = agent.reportsToAgentId ? byId.get(agent.reportsToAgentId) : undefined;
        const line = harnessLine(agent, labels, t("defaultModel"));
        return (
          <li key={agent.id}>
            <Link
              href={`/c/${slug}/agents/${agent.id}`}
              title={agent.runtime.blockedReason ? renderBlockedSentence(agent.runtime.blockedReason) : undefined}
              className="flex h-14 items-center gap-3 px-3 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
            >
              <Identity id={agent.id} name={agent.name} size="md" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-medium text-foreground">{agent.name}</span>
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
                    {/* Six of eight rows read "Researcher · Researcher" or "Route Guide Lead · Route Guide Lead". */}
                    {tr(`${agent.role}.label`) === agent.title ? agent.title : `${tr(`${agent.role}.label`)} · ${agent.title}`}
                    {manager ? ` · ${t("rows.reportsTo", { name: manager.name })}` : ""}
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
              {/*
               * Working now, against merely switched on. The page listed eight agents all marked "Active" above
               * a sidebar reading "3 running". Here "Active" means the agent is not paused or retired, and the
               * obvious reading of it is the other one.
               */}
              {agent.runtime.runningRuns > 0 ? (
                <Badge variant="default" data-testid="agent-running" title={t("rows.runningMeans")}>
                  {t("rows.running")}
                </Badge>
              ) : null}
              <AgentStatusBadge status={agent.status} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
