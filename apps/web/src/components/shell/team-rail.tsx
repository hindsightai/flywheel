"use client";

import { useEffect } from "react";
import { isNewTeamName, type Agent } from "@hindsightai/shared";
import { Plus, Settings, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, cn } from "@hindsightai/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { rememberLastTeam } from "@/lib/last-team";
import { hasInternalResults, type TeamWork } from "@/lib/team-work";
import { useCompanyMaybe } from "@/components/company-context";
import { agentsHref, catalogHref, functionHref, teamHref, TEAM_ITEMS, type TeamNavCount } from "@/components/nav-items";
import { navRowClass, wideOnly, type RailLayout } from "@/components/shell/nav-row";
import { RailCount } from "@/components/shell/rail-count";
import { AgentFace } from "@/components/agent-character/agent-face";

/** The small-caps label over a block of rows. */
const labelClass = (layout: RailLayout) => cn("px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground", wideOnly(layout));

/** The line between two blocks of the rail. */
export function RailSeparator() {
  return <div role="separator" className="mx-2.5 my-1 border-t border-border" />;
}

/**
 * The team block of the rail: one team's work rows, business functions, agents and settings. The switcher at the
 * top of the rail names the team and changes it.
 *
 * The team the page is inside is the team the rail shows. On a page outside a team, the rail shows the last team
 * the person was inside. If that team is gone, or there is no last team, the rail shows the first team.
 */
export function TeamRail({
  slug,
  work,
  shown,
  current,
  layout,
  loading,
  working,
  locationHref,
  workCounts,
  publishedCounts,
}: {
  slug: string;
  work: readonly TeamWork[];
  /** The team the rail shows. The sidebar picks it from the path, the last team, or the first team. */
  shown: TeamWork | null;
  /** The team the path is inside, which the rail remembers. Null on a page outside a team. */
  current: string | null;
  layout: RailLayout;
  /** The agents with a running run. */
  working: ReadonlySet<string>;
  /** On a task page, the row to mark as the person's location. Null on every other page. */
  locationHref: string | null;
  /** True while the teams load. The block draws nothing, so Add a team does not flash for an organization with teams. */
  loading: boolean;
  /** The open work products of each team, by team id. A team left out counts none. */
  workCounts?: ReadonlyMap<string, number> | undefined;
  /** The work products of PRODUCES types each team sent out, by team id. A team left out counts none. */
  publishedCounts?: ReadonlyMap<string, number> | undefined;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const icon = layout === "icon";

  useEffect(() => {
    if (current !== null) rememberLastTeam(slug, current);
  }, [slug, current]);

  if (work.length === 0 || shown === null) {
    if (loading) return null;
    const catalog = catalogHref(slug);
    return (
      <Link href={catalog} aria-current={pathname === catalog ? "page" : undefined} title={t("addTeam")} className={navRowClass(pathname === catalog, layout)}>
        <Plus className="size-4 shrink-0" />
        {icon ? null : <span className={cn("min-w-0 flex-1 truncate", wideOnly(layout))}>{t("addTeam")}</span>}
      </Link>
    );
  }

  const settings = teamHref(slug, shown.team.slug, "settings");
  // Each settings part is its own page under the settings address.
  const inSettings = pathname === settings || pathname.startsWith(`${settings}/`);

  return (
    <div className="flex flex-col gap-0.5">
      <TeamRows
        slug={slug}
        work={shown}
        pathname={pathname}
        locationHref={locationHref}
        layout={layout}
        workCount={workCounts?.get(shown.team.id) ?? 0}
        publishedCount={publishedCounts?.get(shown.team.id) ?? 0}
      />
      {icon ? null : <TeamAgents slug={slug} work={shown} pathname={pathname} working={working} layout={layout} />}
      <RailSeparator />
      <Link href={settings} aria-current={inSettings ? "page" : undefined} title={t("teamSettings")} className={navRowClass(inSettings, layout)}>
        <Settings className="size-4 shrink-0" />
        {icon ? null : <span className={cn("min-w-0 flex-1 truncate", wideOnly(layout))}>{t("teamSettings")}</span>}
      </Link>
    </div>
  );
}

/**
 * The team's work rows, then its business functions under a label.
 *
 * The person's own queue is the Waiting on you row at the top of the rail, so the team has no row for it.
 * Published work is dropped when the traits say no function in the team draws a gallery. A function page
 * leads with its plan, so the plan has no row of its own.
 */
function TeamRows({
  slug,
  work,
  pathname,
  locationHref,
  layout,
  workCount,
  publishedCount,
}: {
  slug: string;
  work: TeamWork;
  pathname: string;
  locationHref: string | null;
  layout: RailLayout;
  workCount: number;
  publishedCount: number;
}) {
  const t = useTranslations("nav");
  const icon = layout === "icon";
  const counts: Record<TeamNavCount, number> = { work: workCount, waiting: work.waitingCount, board: work.boardCount, published: publishedCount };
  const internal = hasInternalResults(work.functions);
  const rows = TEAM_ITEMS.filter((item) => item.id !== "teamWaiting" && (!item.needsGallery || work.showsGallery));
  // A function named after its team reads the team's words twice under the team's name. The row keeps the rest.
  // The prefix ends at a space, so team "Video" leaves "Videos weekly" whole.
  const prefix = `${work.team.name} `;

  return (
    <>
      <ul className="flex flex-col gap-0.5">
        {rows.map((item) => {
          const href = teamHref(slug, work.team.slug, item.segment);
          const page = pathname === href;
          const location = !page && href === locationHref;
          const label = t(item.id === "teamPublished" && internal ? "teamCompleted" : item.id);
          const count = item.count === null ? 0 : counts[item.count];
          const Icon = item.icon;
          return (
            <li key={item.id}>
              <Link href={href} aria-current={page ? "page" : location ? "location" : undefined} title={label} className={navRowClass(page || location, layout)}>
                <Icon className="size-4 shrink-0" />
                {icon ? null : <span className={cn("min-w-0 flex-1 truncate", wideOnly(layout))}>{label}</span>}
                {!icon && count > 0 ? <RailCount count={count} tone="plain" className={wideOnly(layout)} /> : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {work.functions.length > 0 ? (
        <>
          <RailSeparator />
          {icon ? null : <div className={labelClass(layout)}>{t("businessFunctions")}</div>}
          <ul className="flex flex-col gap-0.5">
            {work.functions.map((fn) => {
              const href = functionHref(slug, fn.slug);
              const page = pathname === href || pathname.startsWith(`${href}/`);
              const location = !page && href === locationHref;
              const title = work.functions.length === 1 && isNewTeamName(fn.name) && fn.milestones.some(m => m.key === "installed") && !fn.milestones.some(m => m.key === "plan_accepted")
                ? t("functionSetup") : fn.name;
              const label = title.startsWith(prefix) ? title.slice(prefix.length) : title;
              return (
                <li key={fn.id}>
                  <Link href={href} aria-current={page ? "page" : location ? "location" : undefined} aria-label={icon ? label : undefined} title={title} className={navRowClass(page || location, layout)}>
                    <Workflow className="size-4 shrink-0" />
                    {icon ? null : (
                      <>
                        <span className={cn("min-w-0 flex-1 truncate", wideOnly(layout))}>{label}</span>
                        {fn.status === "paused" ? (
                          <span className={cn("shrink-0 text-[11px] text-muted-foreground", wideOnly(layout))}>
                            <span className="sr-only">, </span>
                            {t("paused")}
                          </span>
                        ) : null}
                        {fn.status === "setting_up" ? (
                          <span className={cn("shrink-0 text-[11px] text-muted-foreground", wideOnly(layout))}>
                            <span className="sr-only">, </span>
                            {t("settingUp")}
                          </span>
                        ) : null}
                      </>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </>
  );
}

/** What stops an agent, when something does. */
function agentNote(agent: Agent): "paused" | "agentNeedsHelp" | "agentNeedsApproval" | null {
  if (agent.status === "paused") return "paused";
  if (agent.status === "pending_approval") return "agentNeedsApproval";
  if (agent.runtime.lastError !== null || agent.runtime.blockedReason !== null) return "agentNeedsHelp";
  return null;
}

/** The size of the agent character in a rail row, in CSS pixels. The row is 32px high. */
const RAIL_FACE = 28;

/** The rail lists this many agents of a team, and links to the rest. */
const AGENT_ROWS = 5;

/** What waits on the person from each agent of the team: its questions and the rules it proposed. */
function waitingByAgent(work: TeamWork): Map<string, number> {
  const counts = new Map<string, number>();
  for (const group of work.waiting) {
    for (const item of [...group.questions, ...group.rules]) {
      if (item.agentId) counts.set(item.agentId, (counts.get(item.agentId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The team's agents under a label. Each row shows the agent character and says its state in a word: working, idle,
 * paused, needs help or approval. The character is awake while the agent works and asleep otherwise. Needs help and
 * approval take the warning colour, because the person acts on them. After five agents, All agents
 * links to the full list.
 *
 * The live runs are the query the rail already polls for its running signal, so this adds no request. The poll is
 * what makes the state change without a reload. A retired agent does no work, so it gets no row. An agent opens
 * inside the team, so the rail stays on the team.
 */
function TeamAgents({ slug, work, pathname, working, layout }: { slug: string; work: TeamWork; pathname: string; working: ReadonlySet<string>; layout: RailLayout }) {
  const t = useTranslations("nav");
  const ta = useTranslations("agents");
  const companyId = useCompanyMaybe()?.id ?? "";
  const agents = useAgents(companyId, { enabled: companyId !== "" });
  const byId = new Map((agents.data ?? []).map((agent) => [agent.id, agent]));
  const members = work.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");
  if (members.length === 0) return null;
  const waiting = waitingByAgent(work);
  const root = agentsHref(slug, work.team.slug);
  const isActive = (agent: Agent) => {
    const href = `${root}/${agent.id}`;
    return pathname === href || pathname.startsWith(`${href}/`);
  };
  // The rail shows five agents. An agent that needs the person, or whose page is open, always keeps its row.
  const needed = (agent: Agent) => isActive(agent) || (waiting.get(agent.id) ?? 0) > 0 || (!working.has(agent.id) && (agentNote(agent) === "agentNeedsHelp" || agentNote(agent) === "agentNeedsApproval"));
  const room = Math.max(0, AGENT_ROWS - members.filter(needed).length);
  let filled = 0;
  const shownAgents = members.filter((agent) => {
    if (needed(agent)) return true;
    if (filled >= room) return false;
    filled += 1;
    return true;
  });
  // The team's own list. The count is the team's, so the page it opens is the team's too.
  const allAgents = root;

  return (
    <div className={cn("flex-col gap-0.5", wideOnly(layout, "flex"))}>
      <RailSeparator />
      <div className={labelClass(layout)}>{t("teamAgents")}</div>
      <ul className="flex flex-col gap-0.5">
        {shownAgents.map((agent) => {
          const href = `${root}/${agent.id}`;
          const active = isActive(agent);
          const runs = working.has(agent.id);
          const note = runs ? null : agentNote(agent);
          const warn = note === "agentNeedsHelp" || note === "agentNeedsApproval";
          const state = runs ? t("workingNow") : note ? t(note) : t("idle");
          const lead = agent.id === work.team.leadAgentId;
          const name = lead ? ta("leadName", { name: agent.name }) : agent.name;
          const label = t("agentState", { name, state });
          return (
            <li key={agent.id}>
              <Link href={href} aria-current={active ? "page" : undefined} aria-label={label} title={agent.name} className={navRowClass(active, layout)}>
                {/* The character is 28px. It starts where the icons of the other rows start, less 6px, so the name moves only 6px. */}
                <AgentFace agent={agent} working={runs} size={RAIL_FACE} className="-ml-1.5" />
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                {lead ? <Badge variant="neutral" className="shrink-0 px-1.5">{ta("lead")}</Badge> : null}
                <span className={cn("shrink-0 text-[11px]", runs ? "text-success-text" : warn ? "text-warning-text" : "text-muted-foreground")}>{state}</span>
              </Link>
            </li>
          );
        })}
        {members.length > shownAgents.length ? (
          <li>
            <Link href={allAgents} className={navRowClass(false, layout)}>
              <span aria-hidden className="-ml-1.5 size-7 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t("allAgents")}</span>
              <RailCount count={members.length} tone="plain" />
            </Link>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
