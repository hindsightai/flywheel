"use client";

import { useEffect } from "react";
import type { Agent } from "@hindsight-os/shared";
import { Check, ChevronsUpDown, Plus, Settings, Users, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { rememberLastTeam } from "@/lib/last-team";
import type { TeamWork } from "@/lib/team-work";
import { useCompanyMaybe } from "@/components/company-context";
import { agentsHref, catalogHref, functionHref, teamHref, TEAM_ITEMS, type TeamNavCount } from "@/components/nav-items";
import { navRowClass } from "@/components/shell/nav-row";
import { RailCount } from "@/components/shell/rail-count";

const labelClass = "hidden px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground md:block";

/** The line between two blocks of the rail. */
export function RailSeparator() {
  return <div role="separator" className="mx-2.5 my-1 border-t border-border" />;
}

/** True while an agent of the team has a running run. The team dot and the agent rows read the same set, so they agree. */
export function teamIsWorking(work: TeamWork, working: ReadonlySet<string>): boolean {
  return work.team.agentIds.some((id) => working.has(id));
}

/** The dot beside a team name: green while an agent of the team works now, grey otherwise. */
function statusDotClass(isWorking: boolean): string {
  return isWorking ? "bg-success" : "bg-muted-foreground/40";
}

/**
 * The team block of the rail: the team dropdown, then one team's work rows, business functions, agents and settings.
 *
 * The team the page is inside is the team the rail shows. On a page outside a team, the rail shows the last team
 * the person was inside. If that team is gone, or there is no last team, the rail shows the first team.
 */
export function TeamRail({
  slug,
  work,
  shown,
  current,
  collapsed,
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
  collapsed: boolean;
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

  useEffect(() => {
    if (current !== null) rememberLastTeam(slug, current);
  }, [slug, current]);

  if (work.length === 0 || shown === null) {
    if (loading) return null;
    const catalog = catalogHref(slug);
    return (
      <Link href={catalog} aria-current={pathname === catalog ? "page" : undefined} title={t("addTeam")} className={navRowClass(pathname === catalog, collapsed)}>
        <Plus className="size-4 shrink-0" />
        {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{t("addTeam")}</span>}
      </Link>
    );
  }

  const settings = teamHref(slug, shown.team.slug, "settings");

  return (
    <div className="flex flex-col gap-0.5">
      <TeamDropdown slug={slug} work={work} shown={shown} collapsed={collapsed} working={working} />
      <RailSeparator />
      <TeamRows
        slug={slug}
        work={shown}
        pathname={pathname}
        locationHref={locationHref}
        collapsed={collapsed}
        workCount={workCounts?.get(shown.team.id) ?? 0}
        publishedCount={publishedCounts?.get(shown.team.id) ?? 0}
      />
      {collapsed ? null : <TeamAgents slug={slug} work={shown} pathname={pathname} working={working} />}
      <RailSeparator />
      <Link href={settings} aria-current={pathname === settings ? "page" : undefined} title={t("teamSettings")} className={navRowClass(pathname === settings, collapsed)}>
        <Settings className="size-4 shrink-0" />
        {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{t("teamSettings")}</span>}
      </Link>
    </div>
  );
}

/** The row that names the team the rail shows, and opens the list of teams. Add a team opens the catalog, because picking a solution is what makes a team. */
function TeamDropdown({ slug, work, shown, collapsed, working }: { slug: string; work: readonly TeamWork[]; shown: TeamWork; collapsed: boolean; working: ReadonlySet<string> }) {
  const t = useTranslations("nav");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* The row truncates a long name. The title carries the whole of it. */}
        <button type="button" title={shown.team.name} aria-label={t("changeTeam", { name: shown.team.name })} className={cn(navRowClass(false, collapsed), "text-left font-medium text-foreground")}>
          {collapsed ? (
            <Users className="size-4 shrink-0" />
          ) : (
            <>
              <Users className="size-4 shrink-0 md:hidden" />
              <span className={cn("hidden size-1.5 shrink-0 rounded-full md:block", statusDotClass(teamIsWorking(shown, working)))} aria-hidden />
              <span className="hidden min-w-0 flex-1 truncate md:block">{shown.team.name}</span>
              {shown.waitingCount > 0 ? <RailCount count={shown.waitingCount} tone="waiting" className="hidden md:block" /> : null}
              <ChevronsUpDown className="hidden size-3.5 shrink-0 text-muted-foreground md:block" />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {work.map((entry) => (
          <DropdownMenuItem key={entry.team.id} asChild>
            <Link href={teamHref(slug, entry.team.slug)} title={entry.team.name} className="flex items-center gap-2">
              <span className={cn("size-1.5 shrink-0 rounded-full", statusDotClass(teamIsWorking(entry, working)))} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{entry.team.name}</span>
              {entry.waitingCount > 0 ? <RailCount count={entry.waitingCount} tone="waiting" /> : null}
              {entry.team.id === shown.team.id ? <Check className="size-4 shrink-0 text-primary" /> : null}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={catalogHref(slug)} className="flex items-center gap-2">
            <Plus className="size-4 shrink-0" />
            {t("addTeam")}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
  collapsed,
  workCount,
  publishedCount,
}: {
  slug: string;
  work: TeamWork;
  pathname: string;
  locationHref: string | null;
  collapsed: boolean;
  workCount: number;
  publishedCount: number;
}) {
  const t = useTranslations("nav");
  const counts: Record<TeamNavCount, number> = { work: workCount, waiting: work.waitingCount, board: work.boardCount, published: publishedCount };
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
          const label = t(item.id);
          const count = item.count === null ? 0 : counts[item.count];
          const Icon = item.icon;
          return (
            <li key={item.id}>
              <Link href={href} aria-current={page ? "page" : location ? "location" : undefined} title={label} className={navRowClass(page || location, collapsed)}>
                <Icon className="size-4 shrink-0" />
                {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{label}</span>}
                {!collapsed && count > 0 ? <span className="hidden shrink-0 text-[11px] tabular-nums text-muted-foreground md:block">{count}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {work.functions.length > 0 ? (
        <>
          <RailSeparator />
          {collapsed ? null : <div className={labelClass}>{t("businessFunctions")}</div>}
          <ul className="flex flex-col gap-0.5">
            {work.functions.map((fn) => {
              const href = functionHref(slug, fn.slug);
              const page = pathname === href || pathname.startsWith(`${href}/`);
              const location = !page && href === locationHref;
              const label = fn.name.startsWith(prefix) ? fn.name.slice(prefix.length) : fn.name;
              return (
                <li key={fn.id}>
                  <Link href={href} aria-current={page ? "page" : location ? "location" : undefined} aria-label={collapsed ? label : undefined} title={fn.name} className={navRowClass(page || location, collapsed)}>
                    <Workflow className="size-4 shrink-0" />
                    {collapsed ? null : (
                      <>
                        <span className="hidden min-w-0 flex-1 truncate md:block">{label}</span>
                        {fn.status === "paused" ? <span className="hidden shrink-0 text-[11px] text-muted-foreground md:block">{t("paused")}</span> : null}
                        {fn.status === "setting_up" ? <span className="hidden shrink-0 text-[11px] text-muted-foreground md:block">{t("settingUp")}</span> : null}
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
 * The team's agents under a label. Each row says its state in a word: working, idle, paused, needs help or
 * approval. A dot repeats the state in colour. Needs help and approval take the warning colour, because the person
 * acts on them. An amber count says how many things of the agent wait on the person.
 *
 * The live runs are the query the rail already polls for its running signal, so this adds no request. The poll is
 * what makes the state change without a reload. A retired agent does no work, so it gets no row. An agent opens
 * inside the team, so the rail stays on the team.
 */
function TeamAgents({ slug, work, pathname, working }: { slug: string; work: TeamWork; pathname: string; working: ReadonlySet<string> }) {
  const t = useTranslations("nav");
  const ta = useTranslations("agents");
  const companyId = useCompanyMaybe()?.id ?? "";
  const agents = useAgents(companyId, { enabled: companyId !== "" });
  const byId = new Map((agents.data ?? []).map((agent) => [agent.id, agent]));
  const members = work.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");
  if (members.length === 0) return null;
  const waiting = waitingByAgent(work);
  const root = agentsHref(slug, work.team.slug);

  return (
    <div className="hidden flex-col gap-0.5 md:flex">
      <RailSeparator />
      <div className={labelClass}>{t("teamAgents")}</div>
      <ul className="flex flex-col gap-0.5">
        {members.map((agent) => {
          const href = `${root}/${agent.id}`;
          const active = pathname === href || pathname.startsWith(`${href}/`);
          const runs = working.has(agent.id);
          const note = runs ? null : agentNote(agent);
          const warn = note === "agentNeedsHelp" || note === "agentNeedsApproval";
          const state = runs ? t("workingNow") : note ? t(note) : t("idle");
          const lead = agent.id === work.team.leadAgentId;
          const name = lead ? ta("leadName", { name: agent.name }) : agent.name;
          const owed = waiting.get(agent.id) ?? 0;
          const label = owed > 0 ? t("agentStateWaiting", { name, state, waiting: t("agentWaiting", { count: owed }) }) : t("agentState", { name, state });
          return (
            <li key={agent.id}>
              <Link href={href} aria-current={active ? "page" : undefined} aria-label={label} title={agent.name} className={navRowClass(active, false)}>
                <span aria-hidden className={cn("mx-[5px] size-1.5 shrink-0 rounded-full", runs ? "bg-success" : warn ? "bg-warning" : "bg-muted-foreground/40")} />
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                {lead ? <Badge variant="neutral" className="shrink-0 px-1.5">{ta("lead")}</Badge> : null}
                {owed > 0 ? <RailCount count={owed} tone="waiting" /> : null}
                <span className={cn("shrink-0 text-[11px]", runs ? "text-success-text" : warn ? "text-warning-text" : "text-muted-foreground")}>{state}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
