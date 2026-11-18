"use client";

import { useState } from "react";
import { ChevronRight, LayoutGrid } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { defaultTeamName, findKind, strategyIsOn, tallySolution, type Solution, type SolutionConnection, type SolutionDelivery, type SolutionStrategy, type SolutionTeamChoice } from "@hindsight-os/shared";
import { Button, cn, Switch } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { useSolution, useStartSolution } from "@/lib/api/solutions";
import { useHarnesses } from "@/lib/api/harnesses";
import { useKindTools } from "@/lib/api/connector-ways";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { catalogHref, functionHref, teamHref } from "@/components/nav-items";
import { OrganizationBar } from "@/components/catalog/organization-bar";
import { RunsOnLine, type RunsOnChoice } from "@/components/catalog/runs-on";
import { defaultTeamChoice, TeamChoice } from "@/components/catalog/team-choice";
import { NO_CHOICE, requiredFilled, StartForm, startInputOf, type StartChoice } from "@/components/catalog/start-form";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { WaysList } from "@/components/connectors/ways-list";

/** The one size of a section heading on this page. */
const H2 = "text-xl font-semibold tracking-tight text-foreground";

/**
 * One catalog entry, before anybody picks it.
 *
 * The outcome first: the numbers the team will improve, then its lines of work. Then one line saying what the
 * team runs on, with Change to open the choice. Then the tools to connect, the team the function joins, and the
 * one button, with what setup asks of the person named item by item.
 */
export function SolutionDetail({ organizationSlug, solutionKey }: { organizationSlug: string; solutionKey: string }) {
  const t = useTranslations("catalog");
  const locale = useLocale();
  const router = useRouter();
  const solution = useSolution(solutionKey);
  const organizations = useCompanies();
  // The organization in the path. Reading "the first one" answered about the wrong organization.
  const organization = organizations.data?.find((row) => row.slug === organizationSlug) ?? null;
  const functions = useBusinessFunctions(organization?.id ?? "");
  // No organization yet means no teams to offer, so the Team field shows the name alone.
  const teams = useTeams(organization?.id ?? "", { enabled: organization !== null });
  const harnesses = useHarnesses();
  const pick = useStartSolution();
  /*
   * Which strategies are on, not which were switched off.
   *
   * A strategy can ship switched off, as long form does, so a list of exclusions could never say that somebody
   * turned it on. Null until the person touches a switch, which means each strategy's own default stands.
   */
  const [chosen, setChosen] = useState<string[] | null>(null);
  // Null until the person touches it, which means the machine's own recommendation.
  const [runsOn, setRunsOn] = useState<RunsOnChoice | null>(null);
  // Null until the person touches the Team field, which means the default of section 3.2 of the design.
  const [teamChosen, setTeamChosen] = useState<SolutionTeamChoice | null>(null);
  // The goal, the fields and the north star. Empty until the person touches them, which means the entry's defaults.
  const [startChoice, setStartChoice] = useState<StartChoice>(NO_CHOICE);

  if (solution.isPending)
    return (
      <Shell>
        <CardSkeleton />
      </Shell>
    );
  if (solution.error)
    return (
      <Shell>
        <ErrorState error={solution.error} onRetry={solution.refetch} />
      </Shell>
    );
  if (!solution.data)
    return (
      <Shell>
        <EmptyState icon={LayoutGrid} title={t("notFound")} description={t("notFoundDetail")} />
      </Shell>
    );

  const entry: Solution = solution.data;
  // Every team this organization already built from this solution. It may build another.
  const running = functions.data?.items.filter((fn) => fn.solutionKey === entry.key) ?? [];
  const tally = tallySolution(entry, chosen);
  const on = entry.strategies.filter((strategy) => strategyIsOn(strategy, chosen)).map((strategy) => strategy.key);
  // The harness by its own name, so the line reads "6 agents on Claude Code" rather than a kind.
  // Empty until detection answers, and the line says the team without it rather than "6 agents on ".
  const harnessName = harnesses.data?.items.find((item) => item.kind === runsOn?.kind)?.label ?? "";
  // What this pick will ask of a person: the questions that block, and the tools the strategies left on need.
  const teamOptions = organization ? (teams.data?.items ?? []) : [];
  const team = teamChosen ?? defaultTeamChoice(teamOptions, entry.identity.category);
  // A new team needs a name. The button waits until the field holds one.
  const teamNamed = team.kind === "existing" || team.name.trim() !== "";
  // Spec section 8: the line counts only what blocks the start. A question is a field of the form, so only a job
  // that blocks counts. A required field holds the button instead.
  const blockingJobs = entry.startingWork.jobs.filter((job) => job.blocks);
  const asks = blockingJobs.length;
  const fieldsFilled = requiredFilled(entry, startChoice);
  // The read slots only. A delivery is a home the lead picks in the plan, so setup makes no task for it.
  // The tally holds no suggested slot. A required one blocks the start. A recommended one can come later.
  const requiredSlots = tally.connections.filter((slot) => slot.level === "required");
  const required = requiredSlots.length;
  const later = tally.connections.filter((slot) => slot.level === "recommended").length;
  const mayBeSuggested = entry.startingWork.connections.some((slot) => slot.level === "suggested");
  const homes = entry.deliveries.length;
  // Media parity, Task B2: the roles that run programs on this machine. The install grants each one code access.
  const codeRoles = entry.roles.filter((role) => role.codeAccess === true).map((role) => role.name);

  // The last one on cannot be switched off: a function with no line of output has nothing to make.
  const toggleStrategy = (key: string) => {
    const next = on.includes(key) ? on.filter((item) => item !== key) : [...on, key];
    if (next.length === 0) return;
    setChosen(next);
  };
  // The button waits until the organization in the path is known, so the pick always names it.
  const start = () => {
    if (!organization) return;
    pick.mutate({ organizationId: organization.id, key: entry.key, input: { name: "", strategies: on, harness: runsOn, team: team.kind === "new" ? { kind: "new", name: team.name.trim() } : team, ...startInputOf(entry, startChoice) } }, { onSuccess: (made) => router.push(teamHref(made.organizationSlug, made.teamSlug, "waiting")) });
  };

  return (
    <Shell>
      <OrganizationBar organization={organization} />
      <nav aria-label={t("breadcrumb")} className="mt-6 flex flex-wrap items-center gap-1 text-sm">
        <Link href={catalogHref(organizationSlug)} className="inline-flex min-h-11 items-center text-info-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0">
          {t("solutions")}
        </Link>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        <Link href={catalogHref(organizationSlug, entry.identity.category)} className="inline-flex min-h-11 items-center text-info-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0">
          {t(`category.${entry.identity.category}`)}
        </Link>
      </nav>

      <header className="mt-4">
        <h1 className="text-3xl font-semibold tracking-tight text-balance text-foreground">{entry.identity.name}</h1>
        <p className="mt-3 max-w-[60ch] text-base leading-relaxed text-muted-foreground">{entry.identity.oneLine}</p>
        {/* The team, by role. One per role the entry declares, whatever is switched on. */}
        <ul className="mt-5 flex flex-wrap gap-2" aria-label={t("theTeam")}>
          {entry.roles.map((role) => (
            <li key={role.key} className="rounded-md border border-border bg-card px-2.5 py-1 text-sm text-foreground">
              {role.title}
            </li>
          ))}
        </ul>
      </header>

      {/*
       * The numbers it reports back.
       *
       * It reads them and tells you. They are not targets: nothing here drives a team to make a number go up,
       * and a card that read "Volume / Signal 01" said the opposite.
       */}
      {entry.reports.length > 0 ? (
        <section className="mt-12" aria-labelledby="entry-improves">
          <h2 id="entry-improves" className={H2}>
            {t("reportsHeading")}
          </h2>
          <ul className="mt-4 grid overflow-hidden rounded-lg border border-border bg-card sm:grid-cols-3">
            {entry.reports.map((report) => (
              <li key={report.name} data-testid="solution-number" className="border-b border-border p-5 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
                <h3 className="text-base font-semibold text-foreground">{report.name}</h3>
                {/* What the team does about the number. A metric name alone says nothing to somebody deciding. */}
                {report.does ? <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{report.does}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* The lines of work. With more than one, the switches choose the team the pick hires. */}
      {entry.strategies.length > 0 ? (
        <section className="mt-12" aria-labelledby="entry-lines">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 id="entry-lines" className={H2}>
              {t("linesHeading", { count: entry.strategies.length })}
            </h2>
            {entry.strategies.length > 1 ? <p className="text-sm tabular-nums text-muted-foreground">{t("linesOn", { on: tally.strategiesOn, total: tally.strategiesTotal })}</p> : null}
          </div>
          {entry.strategies.length > 1 ? <p className="mt-1 text-sm text-muted-foreground">{t("operatingDetail")}</p> : null}
          <ul className="mt-4 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {entry.strategies.map((strategy) => (
              <StrategyRow
                key={strategy.key}
                strategy={strategy}
                agents={strategy.roles.map((key) => entry.roles.find((role) => role.key === key)?.title ?? key)}
                on={on.includes(strategy.key)}
                lastOn={on.length === 1 && on[0] === strategy.key}
                switchable={entry.strategies.length > 1}
                onToggle={() => toggleStrategy(strategy.key)}
                t={t}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {/* What the team runs on: one line. Change opens the harness and the model in place. */}
      <section className="mt-8 rounded-lg border border-border bg-card px-5 py-4" aria-label={t("runsOn.label")}>
        <RunsOnLine companyId={organization?.id ?? ""} value={runsOn} onChange={setRunsOn} roleModels={entry.roles.flatMap((role) => role.models)} />
      </section>

      {/* What the team connects: each read slot by kind, with the tools of the kind. Then the homes the lead picks. */}
      {tally.connections.length + entry.deliveries.length > 0 || mayBeSuggested ? (
        <section className="mt-12" aria-labelledby="entry-connects">
          <h2 id="entry-connects" className={H2}>
            {t("connectsHeading")}
          </h2>
          <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{t("connectsDetail")}</p>
          {mayBeSuggested ? <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{t("connectsSuggested")}</p> : null}
          <ul className="mt-4 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {tally.connections.map((slot) => (
              <ReadSlot key={slot.key} slot={slot} companyId={organization?.id ?? null} t={t} />
            ))}
            {entry.deliveries.map((delivery) => (
              <DeliveryRow key={delivery.key} delivery={delivery} t={t} />
            ))}
          </ul>
        </section>
      ) : null}

      {/*
       * The end of the page: the team the function joins, what the button builds, and what setup asks.
       *
       * Running already: this organization has the team, and the way to it sits under the button.
       */}
      <section className="mt-12 rounded-lg border border-border bg-card p-5 sm:p-8">
        {/* The team the function joins. Above the button, because the button builds into it. */}
        {/* What the person is trying to do, and the fields that goal needs. Every field has a default. */}
        <StartForm entry={entry} value={startChoice} onChange={setStartChoice} />
        <TeamChoice teams={teamOptions} defaultName={defaultTeamName(entry.identity.category)} value={team} onChange={setTeamChosen} className="mt-6 border-b border-border pb-6" />
        <div className="mt-6 flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            {running.length > 0 ? <p className="mb-1 text-sm text-muted-foreground">{t("alreadyRunning", { count: running.length })}</p> : null}
            <p className="text-xl font-semibold tracking-tight text-foreground">
              {tally.agents === 0
                ? t("nothingSelected")
                : harnessName
                  ? t("teamLine", { agents: tally.agents, harness: harnessName })
                  : t("teamLinePlain", { agents: tally.agents })}
            </p>
            {/* What setup asks of the person, by kind, and then each item by name. */}
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {asks + required === 0 ? t("setupNeedsNothing") : t("setupNeeds", { asks, required, both: asks > 0 && required > 0 ? "yes" : "no" })}
            </p>
            {asks + required > 0 ? (
              <ul className="mt-1 flex flex-col gap-1 text-sm leading-relaxed text-foreground" data-testid="setup-items">
                {blockingJobs.map((job) => (
                  <li key={job.key}>{t("setupAsk", { title: job.title })}</li>
                ))}
                {requiredSlots.map((slot) => (
                  <li key={slot.key}>{t("setupConnect", { label: findKind(slot.kind)?.label ?? slot.label })}</li>
                ))}
              </ul>
            ) : null}
            {later > 0 ? <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t("setupLater", { count: later })}</p> : null}
            {homes > 0 ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t("homesLine", { homes })}</p> : null}
            {entry.firstOutputWithin ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t("firstOutput", { when: entry.firstOutputWithin })}</p> : null}
            {/* The install grants these roles code access by itself. The person reads it here and ticks nothing. */}
            {codeRoles.length > 0 ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t("runsPrograms", { roles: new Intl.ListFormat(locale, { type: "conjunction" }).format(codeRoles), count: codeRoles.length })}</p> : null}
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2 md:items-end">
            <Button className="h-11 px-6 text-sm" disabled={tally.agents === 0 || !organization || !teamNamed || !fieldsFilled || pick.isPending} onClick={start}>
              {pick.isPending ? t("settingUp") : t("setUpThisProcess")}
            </Button>
            {fieldsFilled ? null : <p className="text-sm text-muted-foreground md:text-right">{t("start.requiredMissing")}</p>}
            <p className="text-sm text-muted-foreground md:text-right">{t("nobodyHired")}</p>
            {/*
             * A way to what exists already, under the button rather than in place of it.
             *
             * The link names the act. A team's name is whatever the pick was given, so a control reading "Go to
             * Example channel" tells a person nothing about where it goes.
             */}
            {running.length > 0 ? (
              <Link href={functionHref(organization?.slug ?? "", running[0]!.slug)} className="inline-flex min-h-11 items-center text-sm text-info-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:justify-end sm:min-h-0">
                {t("goToExisting", { count: running.length })}
              </Link>
            ) : null}
          </div>
        </div>
      </section>
    </Shell>
  );
}

/** The page's own frame. The catalog has no rail, and neither does one process inside it. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto w-full max-w-[880px] px-4 py-6 sm:px-6 sm:py-8">{children}</div>
    </div>
  );
}

/**
 * One read slot. A required slot is needed to start. A recommended one is optional: the row says what it unlocks
 * and what the team does until the person connects it. The page draws no Connect button: nothing is installed
 * yet. With no organization, the slot shows the kind alone. The page lists no suggested slot.
 */
function ReadSlot({ slot, companyId, t }: { slot: SolutionConnection; companyId: string | null; t: ReturnType<typeof useTranslations<"catalog">> }) {
  const tools = useKindTools(companyId ?? "", slot.kind, slot.suggested, { enabled: companyId !== null });
  const label = findKind(slot.kind)?.label ?? slot.label;
  const optional = slot.level !== "required";
  return (
    <li data-testid={`read-slot-${slot.key}`} className="p-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold text-foreground">{label}</h3>
        <span className={cn("text-sm", optional ? "text-muted-foreground" : "font-medium text-foreground")}>{optional ? t("levelRecommended") : t("levelRequired")}</span>
      </div>
      <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{slot.purpose}</p>
      {optional ? (
        <>
          <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("slotUnlocks", { unlocks: slot.unlocks })}</p>
          {slot.fallback.trim() ? <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("slotFallback", { fallback: slot.fallback })}</p> : null}
        </>
      ) : null}
      {companyId !== null && tools.data ? (
        <ul className="mt-4 flex flex-col gap-4">
          {tools.data.tools.map((tool) => (
            <li key={tool.identity} className="flex flex-col gap-2">
              <div className="flex items-center gap-2.5">
                <ConnectorLogo slug={tool.identity} name={tool.name} logo={tool.logo} size={24} />
                <span className="text-sm font-medium text-foreground">{tool.name}</span>
              </div>
              <WaysList tool={tool} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** One home for the work. The lead picks the tool in the plan, so the row names the kind and no tool. */
function DeliveryRow({ delivery, t }: { delivery: SolutionDelivery; t: ReturnType<typeof useTranslations<"catalog">> }) {
  return (
    <li data-testid={`delivery-${delivery.key}`} className="p-5">
      <h3 className="text-base font-semibold text-foreground">{delivery.label}</h3>
      <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("deliveryLine", { kind: delivery.kinds.map((kind) => findKind(kind)?.label ?? kind).join(" or ") })}</p>
      <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{delivery.purpose}</p>
      <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("deliveryFallback")}</p>
    </li>
  );
}

/**
 * One line of work: its name, what it makes, and the agents it needs.
 *
 * An entry with one line of work draws no switch: there is nothing to choose. With more, each line has a switch.
 */
function StrategyRow({
  strategy,
  agents,
  on,
  lastOn,
  switchable,
  onToggle,
  t,
}: {
  strategy: SolutionStrategy;
  /** The roles this line of work needs, by title. Which agents do which part is why somebody reads this. */
  agents: readonly string[];
  on: boolean;
  /** The only one left on. Its switch stays on, because a function with no line of output has nothing to make. */
  lastOn: boolean;
  /** False when the entry has one line of work. */
  switchable: boolean;
  onToggle: () => void;
  t: ReturnType<typeof useTranslations<"catalog">>;
}) {
  return (
    <li data-testid="strategy" data-on={on} className={cn("flex items-start justify-between gap-6 p-5 transition-opacity", on ? null : "opacity-60")}>
      <div className="min-w-0">
        <h3 className="text-base font-semibold text-foreground">{strategy.name}</h3>
        <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{strategy.description}</p>
        {/*
         * Who does this part. The roles at the top are the whole team; these are the ones this line needs. With one
         * line of work they are the whole team again, so the row does not repeat them.
         */}
        {switchable ? (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={t("agentsLabel")}>
            {agents.map((title) => (
              <li key={title} className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {title}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {switchable ? (
        <div className="flex min-h-11 shrink-0 flex-col items-end justify-start gap-1 sm:min-h-0">
          <Switch className="relative after:absolute after:-inset-3 after:content-['']" checked={on} disabled={lastOn} onCheckedChange={onToggle} aria-label={t("includeStrategy", { name: strategy.name })} />
          {lastOn ? <span className="text-xs text-muted-foreground">{t("keepOne")}</span> : null}
        </div>
      ) : null}
    </li>
  );
}
