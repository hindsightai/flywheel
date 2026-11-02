"use client";

import { ArrowLeft, ListChecks, Settings, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import type { TeamWork } from "@/lib/team-work";
import { useAgents } from "@/lib/api/agents";
import { useLiveRuns } from "@/lib/api/runs";
import { useCompanyMaybe } from "@/components/company-context";
import { catalogHref, companyHref, functionHref, planHref, teamHref, TEAM_ITEMS, type TeamNavCount } from "@/components/nav-items";
import { navRowClass } from "@/components/shell/nav-row";

const labelClass = "px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground";

/** The line between two blocks of the rail. */
export function RailSeparator() {
  return <div role="separator" className="mx-2.5 my-1 border-t border-border" />;
}

/** The dot beside a team name: green while a function runs, amber while one is still being set up, grey otherwise. */
function statusDotClass(work: TeamWork): string {
  if (work.runningCount > 0) return "bg-success";
  if (work.functions.some((fn) => fn.status === "setting_up")) return "bg-warning";
  return "bg-muted-foreground/40";
}

/**
 * The teams block of the top-level menu: one row per team, then Add a team.
 *
 * UX spec section 4. A team row has a status dot and the name, and it opens the team dashboard. The rows of
 * a team are in the team menu, so nothing sits under a team here.
 */
export function TeamRail({ slug, work, collapsed }: { slug: string; work: readonly TeamWork[]; collapsed: boolean }) {
  const t = useTranslations("nav");
  const pathname = usePathname();

  if (collapsed) {
    return (
      <ul className="flex flex-col gap-0.5">
        {work.map(({ team }) => (
          <li key={team.id}>
            <Link href={teamHref(slug, team.slug)} title={team.name} aria-label={team.name} className={navRowClass(false, true)}>
              <Users className="size-4 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="hidden flex-col gap-0.5 md:flex">
      <div className={labelClass}>{t("teamsSection")}</div>
      <ul className="flex flex-col gap-0.5">
        {work.map((team) => (
          <li key={team.team.id}>
            {/* The row truncates a long name. The title carries the whole of it. */}
            <Link href={teamHref(slug, team.team.slug)} title={team.team.name} className={navRowClass(false, false)}>
              <span className={cn("size-1.5 shrink-0 rounded-full", statusDotClass(team))} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{team.team.name}</span>
            </Link>
          </li>
        ))}
        {/*
         * The last row of the teams block. It opens the catalog, because picking a solution is what makes a team.
         * Nothing else in the product reaches the catalog.
         */}
        <li>
          <Link href={catalogHref(slug)} aria-current={pathname === catalogHref(slug) ? "page" : undefined} className={navRowClass(pathname === catalogHref(slug), false)}>
            <span className="min-w-0 flex-1 truncate">{t("addTeam")}</span>
          </Link>
        </li>
      </ul>
    </div>
  );
}

/**
 * The team menu. Inside a team the rail shows this menu and nothing else.
 *
 * UX spec section 4: a back row to Home, the team's name, the four rows of work with their counts, the
 * plan, the team's agents under a label, the business functions under a label, then the team's settings.
 * `work` is null while the teams load, so the rows draw before the name and the counts.
 *
 * A team with one function has one Plan row and no Business functions label. A team with several functions
 * lists them under the label, and each function page leads with its plan. So that team has no Plan row.
 */
export function TeamMenu({ slug, teamSlug, work, collapsed }: { slug: string; teamSlug: string; work: TeamWork | null; collapsed: boolean }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const counts: Record<TeamNavCount, number> = { waiting: work?.waitingCount ?? 0, board: work?.boardCount ?? 0, published: work?.published.length ?? 0 };
  // The menu hides a page the traits say is absent. A function that reviews no output fills no gallery.
  const rows = TEAM_ITEMS.filter((item) => !item.needsGallery || (work?.showsGallery ?? false));
  const settingsHref = teamHref(slug, teamSlug, "settings");
  const back = t("allTeams");
  const only = work?.functions.length === 1 ? work.functions[0]! : null;
  const plan = only ? planHref(slug, only.slug) : null;
  const several = (work?.functions.length ?? 0) > 1;

  return (
    <div data-testid="team-menu" className="flex flex-col gap-0.5">
      <ul className="flex flex-col gap-0.5">
        <li>
          <Link href={companyHref(slug, "overview")} title={back} aria-label={back} className={navRowClass(false, collapsed)}>
            <ArrowLeft className="size-4 shrink-0" />
            {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{back}</span>}
          </Link>
        </li>
      </ul>
      {work && !collapsed ? (
        <h2 title={work.team.name} className="hidden h-8 items-center gap-2.5 px-2.5 text-[13px] font-medium text-foreground md:flex">
          <span className={cn("size-1.5 shrink-0 rounded-full", statusDotClass(work))} aria-hidden />
          <span className="min-w-0 flex-1 truncate">{work.team.name}</span>
        </h2>
      ) : null}
      <RailSeparator />
      <ul className="flex flex-col gap-0.5">
        {rows.map((item) => {
          const href = teamHref(slug, teamSlug, item.segment);
          const active = pathname === href;
          const label = t(item.id);
          const count = item.count === null ? 0 : counts[item.count];
          const Icon = item.icon;
          return (
            <li key={item.id}>
              <Link href={href} aria-current={active ? "page" : undefined} title={label} className={navRowClass(active, collapsed)}>
                <Icon className="size-4 shrink-0" />
                {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{label}</span>}
                {!collapsed && count > 0 ? <span className="hidden shrink-0 text-[11px] tabular-nums text-muted-foreground md:block">{count}</span> : null}
              </Link>
            </li>
          );
        })}
        {plan ? (
          <li>
            <Link href={plan} aria-current={pathname === plan ? "page" : undefined} title={t("teamPlan")} className={navRowClass(pathname === plan, collapsed)}>
              <ListChecks className="size-4 shrink-0" />
              {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{t("teamPlan")}</span>}
            </Link>
          </li>
        ) : null}
      </ul>
      {work && !collapsed ? <TeamAgents slug={slug} work={work} /> : null}
      {work && several && !collapsed ? (
        <div className="hidden flex-col gap-0.5 md:flex">
          <RailSeparator />
          <div className={labelClass}>{t("businessFunctions")}</div>
          <ul className="flex flex-col gap-0.5">
            {work.functions.map((fn) => {
              const href = functionHref(slug, fn.slug);
              // A function named after its team reads the team's words twice under the team's name. The row keeps the rest.
              // The prefix ends at a space, so team "Video" leaves "Videos weekly" whole.
              const prefix = `${work.team.name} `;
              const label = fn.name.startsWith(prefix) ? fn.name.slice(prefix.length) : fn.name;
              return (
                <li key={fn.id}>
                  <Link href={href} aria-current={pathname === href ? "page" : undefined} title={fn.name} className={navRowClass(pathname === href, false)}>
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {fn.status === "paused" ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("paused")}</span> : null}
                    {fn.status === "setting_up" ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("settingUp")}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <RailSeparator />
      <ul className="flex flex-col gap-0.5">
        <li>
          <Link href={settingsHref} aria-current={pathname === settingsHref ? "page" : undefined} title={t("settings")} className={navRowClass(pathname === settingsHref, collapsed)}>
            <Settings className="size-4 shrink-0" />
            {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{t("settings")}</span>}
          </Link>
        </li>
      </ul>
    </div>
  );
}

/**
 * The team's agents, flat under one label. A dot shows beside an agent while it has a running run.
 *
 * The live runs are the query the rail already polls for its running signal, so this adds no request. The
 * poll is what makes the dot come and go without a reload. A retired agent does no work, so it gets no row.
 */
function TeamAgents({ slug, work }: { slug: string; work: TeamWork }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const companyId = useCompanyMaybe()?.id ?? "";
  const agents = useAgents(companyId, { enabled: companyId !== "" });
  const live = useLiveRuns(companyId, { enabled: companyId !== "" });
  const byId = new Map((agents.data ?? []).map((agent) => [agent.id, agent]));
  const members = work.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");
  if (members.length === 0) return null;
  const working = new Set((live.data?.items ?? []).filter((item) => item.run.status === "running").map((item) => item.agent.id));
  return (
    <div className="hidden flex-col gap-0.5 md:flex">
      <RailSeparator />
      <div className={labelClass}>{t("teamAgents")}</div>
      <ul className="flex flex-col gap-0.5">
        {members.map((agent) => {
          // The agent opens inside the team, so the rail keeps this menu and marks the agent's row.
          const root = teamHref(slug, work.team.slug, `agents/${agent.id}`);
          const href = `${root}/overview`;
          const active = pathname === root || pathname.startsWith(`${root}/`);
          const runs = working.has(agent.id);
          return (
            <li key={agent.id}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                aria-label={runs ? t("agentWorking", { name: agent.name }) : agent.name}
                title={agent.name}
                className={navRowClass(active, false)}
              >
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                {runs ? <span role="img" aria-label={t("workingNow")} className="size-1.5 shrink-0 rounded-full bg-success" /> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
