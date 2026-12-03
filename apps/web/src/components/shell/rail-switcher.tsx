"use client";

import { useState } from "react";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Identity, Skeleton } from "@hindsight-os/ui";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";
import type { TeamWork } from "@/lib/team-work";
import { CreateCompanyDialog } from "@/components/create-company-dialog";
import { catalogHref, companyHref, teamHref } from "@/components/nav-items";
import { RailCount } from "@/components/shell/rail-count";

/** The dot beside a team name: green while an agent of the team works now, grey otherwise. */
export function teamDotClass(isWorking: boolean): string {
  return isWorking ? "bg-success" : "bg-muted-foreground/40";
}

/** True while an agent of the team has a running run. The team dot and the agent rows read the same set, so they agree. */
export function teamIsWorking(work: TeamWork, working: ReadonlySet<string>): boolean {
  return work.team.agentIds.some((id) => working.has(id));
}

/**
 * The top of the rail. The organization's name, in small type, opens the organization overview. Under it the team's
 * name, in large type, opens the team menu. Under that, each other team with something waiting on the person has a
 * badge with its count. The badge is filled, so it reads before the tinted count of the shown team. A badge switches
 * to its team.
 *
 * The menu lists every team with what waits on it and whether an agent of it works now, then Add a team. Add a
 * team opens the catalog, because picking a solution is what makes a team. The organization comes last and in
 * quiet type, because a person changes it rarely. With one organization the menu names it and offers Create an
 * organization. With more, it lists them to switch.
 *
 * `layout` says how the rail draws: `icon` is the collapsed rail, `responsive` is the icon rail below `md` and the
 * full rail above it, and `full` is the drawer on a phone.
 */
export function RailSwitcher({
  slug,
  work,
  shown,
  working,
  loading,
  layout,
}: {
  slug: string;
  work: readonly TeamWork[];
  shown: TeamWork | null;
  working: ReadonlySet<string>;
  loading: boolean;
  layout: "icon" | "responsive" | "full";
}) {
  const t = useTranslations("nav");
  const ts = useTranslations("shell");
  const router = useRouter();
  const pathname = usePathname();
  const organizations = useCompanies();
  const [creating, setCreating] = useState(false);
  const organization = organizations.data?.find((candidate) => candidate.slug === slug);
  const others = (organizations.data ?? []).filter((candidate) => candidate.slug !== slug);
  const organizationName = organization?.name ?? (organizations.isPending ? null : slug);
  const teamName = shown?.team.name ?? null;
  const waiting = shown?.waitingCount ?? 0;
  const isWorking = shown !== null && teamIsWorking(shown, working);
  const overviewHref = companyHref(slug, "overview");
  const otherTeams = work.filter((entry) => entry.team.id !== shown?.team.id && entry.waitingCount > 0);

  // The dot says in colour whether an agent of the team works now. The name and the title say it in words.
  const state = isWorking ? t("teamWorking") : t("teamIdle");
  const label =
    teamName === null
      ? ts("switchCompany")
      : waiting > 0
        ? t("changeTeamWaiting", { name: teamName, organization: organizationName ?? slug, count: waiting, state })
        : t("changeTeam", { name: teamName, organization: organizationName ?? slug, state });

  const go = (nextSlug: string) => {
    rememberLastCompany(nextSlug);
    router.push(`/c/${nextSlug}`);
  };

  // What shows only on the full rail: hidden on the icon rail, hidden below `md` on the responsive rail.
  const wide = layout === "full" ? "flex" : "hidden md:flex";
  const icon = layout === "icon";

  const mark = (
    <span aria-hidden className="relative flex shrink-0">
      {organization ? <Identity id={organization.id} name={organization.name} plain size="sm" /> : <Skeleton className="size-6 rounded-[6px]" />}
      {shown ? <span className={cn("absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-card", teamDotClass(isWorking))} /> : null}
    </span>
  );

  return (
    <>
      <CreateCompanyDialog open={creating} onOpenChange={setCreating} />
      {icon ? null : organizationName ? (
        <Link
          href={overviewHref}
          aria-current={pathname === overviewHref ? "page" : undefined}
          aria-label={t("organizationOverview", { organization: organizationName })}
          title={t("organizationOverview", { organization: organizationName })}
          className={cn("min-w-0 items-center gap-2 rounded-md px-2 py-1 text-[11px] leading-4 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground", wide)}
        >
          <span aria-hidden className="flex shrink-0">
            {organization ? <Identity id={organization.id} name={organization.name} plain size="xs" /> : null}
          </span>
          <span className="min-w-0 truncate">{organizationName}</span>
        </Link>
      ) : (
        <span className={cn("px-2 py-1", wide)}>
          <Skeleton data-testid="organization-switcher-skeleton" className="my-0.5 h-3 w-20" />
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/* The control truncates a long name. The title carries the whole of it. */}
          <button
            type="button"
            aria-label={label}
            title={teamName ? `${teamName}. ${state}.` : (organizationName ?? undefined)}
            className={cn(
              "relative flex w-full min-w-0 items-center gap-2.5 rounded-md text-left transition-colors hover:bg-accent",
              icon ? "h-12 justify-center px-0" : layout === "responsive" ? "h-12 justify-center px-0 md:h-9 md:justify-start md:px-2" : "h-9 px-2",
            )}
          >
            {/* The icon rail has no room for the names. It shows the organization's mark with the team's dot. */}
            <span className={cn("shrink-0", icon ? "flex" : layout === "responsive" ? "flex md:hidden" : "hidden")}>{mark}</span>
            {icon ? null : (
              <>
                {shown ? (
                  <span aria-hidden className={cn("w-6 shrink-0 items-center justify-center", wide)}>
                    <span className={cn("size-2 rounded-full", teamDotClass(isWorking))} />
                  </span>
                ) : null}
                <span className={cn("min-w-0 flex-1 flex-col", wide)}>
                  {teamName ? (
                    <span className="truncate text-[13px] font-semibold leading-5 text-foreground">{teamName}</span>
                  ) : loading ? (
                    <Skeleton className="mt-0.5 h-4 w-24" />
                  ) : (
                    // An organization with no team still opens the menu, to add one or to change the organization.
                    <span className="truncate text-[13px] leading-5 text-muted-foreground">{t("teams")}</span>
                  )}
                </span>
                {waiting > 0 ? <RailCount count={waiting} tone="waiting" className={cn(layout === "full" ? "block" : "hidden md:block")} /> : null}
                <ChevronsUpDown className={cn("size-3.5 shrink-0 text-muted-foreground", layout === "full" ? "block" : "hidden md:block")} />
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          {work.length > 0 ? <DropdownMenuLabel>{t("teams")}</DropdownMenuLabel> : null}
          {work.map((entry) => {
            const entryWorking = teamIsWorking(entry, working);
            return (
              <DropdownMenuItem key={entry.team.id} asChild>
                <Link href={teamHref(slug, entry.team.slug)} title={entry.team.name} className="flex items-center gap-2">
                  <span className={cn("size-1.5 shrink-0 rounded-full", teamDotClass(entryWorking))} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{entry.team.name}</span>
                  {entry.waitingCount > 0 ? <RailCount count={entry.waitingCount} tone="waiting" /> : null}
                  <span className={cn("shrink-0 text-[11px]", entryWorking ? "text-success-text" : "text-muted-foreground")}>
                    <span className="sr-only">, </span>
                    {entryWorking ? t("workingNow") : t("idle")}
                  </span>
                  {entry.team.id === shown?.team.id ? <Check className="size-4 shrink-0 text-primary" aria-hidden /> : <span className="size-4 shrink-0" aria-hidden />}
                </Link>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuItem asChild>
            <Link href={catalogHref(slug)} className="flex items-center gap-2">
              <Plus className="size-4 shrink-0" aria-hidden />
              {t("addTeam")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {others.length > 0 ? (
            <>
              <DropdownMenuLabel>{ts("companies")}</DropdownMenuLabel>
              {organization ? (
                <DropdownMenuItem disabled className="flex items-center gap-2 text-[12px] text-muted-foreground data-[disabled]:opacity-100">
                  <span aria-hidden className="flex">
                    <Identity id={organization.id} name={organization.name} plain size="xs" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{organization.name}</span>
                  <Check className="size-4 shrink-0 text-primary" aria-hidden />
                </DropdownMenuItem>
              ) : null}
              {others.map((candidate) => (
                <DropdownMenuItem key={candidate.id} onSelect={() => go(candidate.slug)} className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <span aria-hidden className="flex">
                    <Identity id={candidate.id} name={candidate.name} plain size="xs" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{candidate.name}</span>
                  <span className="size-4 shrink-0" aria-hidden />
                </DropdownMenuItem>
              ))}
            </>
          ) : organizationName ? (
            <DropdownMenuLabel className="truncate text-[12px] font-normal normal-case tracking-normal">{organizationName}</DropdownMenuLabel>
          ) : null}
          {/* P2 decision 4: this opens the dialog. It used to open `/auth`, which signs the person in again. */}
          <DropdownMenuItem onSelect={() => setCreating(true)} className="text-[12px] text-muted-foreground">
            <Plus className="size-4" aria-hidden />
            {ts("createCompany")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {otherTeams.length > 0 ? (
        <ul
          aria-label={t("otherTeamsWaiting")}
          className={cn(
            "flex gap-1 pt-1",
            icon ? "flex-col items-center" : layout === "responsive" ? "flex-col items-center md:flex-row md:flex-wrap md:items-start md:px-2" : "flex-row flex-wrap px-2",
          )}
        >
          {otherTeams.map((entry) => {
            const name = t("otherTeamWaiting", { name: entry.team.name, count: entry.waitingCount });
            return (
              <li key={entry.team.id} className="min-w-0 max-w-full">
                <Link
                  href={teamHref(slug, entry.team.slug)}
                  aria-label={name}
                  title={name}
                  className="flex min-w-0 items-center gap-1.5 rounded-full bg-warning p-0.5 text-[11px] font-medium leading-4 text-black transition-opacity hover:opacity-85"
                >
                  <span className={cn("min-w-0 truncate pl-1.5", icon ? "hidden" : layout === "responsive" ? "hidden md:inline" : "inline")}>{entry.team.name}</span>
                  <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-black/15 px-1 font-semibold tabular-nums">{entry.waitingCount > 99 ? "99+" : entry.waitingCount}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}
