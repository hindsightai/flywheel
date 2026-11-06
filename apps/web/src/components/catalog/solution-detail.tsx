"use client";

import { useState } from "react";
import { ArrowRight, ChevronRight, LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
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
import { RunsOn, type RunsOnChoice } from "@/components/catalog/runs-on";
import { defaultTeamChoice, TeamChoice } from "@/components/catalog/team-choice";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { WaysList } from "@/components/connectors/ways-list";

/** A colour per role chip, so a team reads as a set of people rather than a list. */
const ROLE_DOTS = ["bg-chart-1", "bg-chart-3", "bg-chart-5", "bg-chart-2", "bg-chart-4", "bg-chart-6"];

/**
 * One process, before anybody picks it.
 *
 * The numbers it will report, each with the way to connect what feeds it. Then how it runs: a numbered row per
 * strategy with its output, its cadence and the agents it needs, and a switch on each. Then what the team runs
 * on. Then the team the function joins, and the one button that starts it, under a line saying exactly what is
 * about to be hired.
 */
export function SolutionDetail({ organizationSlug, solutionKey }: { organizationSlug: string; solutionKey: string }) {
  const t = useTranslations("catalog");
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
  // Spec section 8: the line counts only what blocks the start. A question that does not block waits for nobody.
  const asks = entry.startingWork.asks.filter((ask) => ask.blocks).length;
  // The read slots only. A delivery is a home the lead picks in the plan, so setup makes no task for it.
  // The tally holds no suggested slot. A required one blocks the start. A recommended one can come later.
  const required = tally.connections.filter((slot) => slot.level === "required").length;
  const later = tally.connections.filter((slot) => slot.level === "recommended").length;
  const mayBeSuggested = entry.startingWork.connections.some((slot) => slot.level === "suggested");
  const homes = entry.deliveries.length;

  // The last one on cannot be switched off: a function with no line of output has nothing to make.
  const toggleStrategy = (key: string) => {
    const next = on.includes(key) ? on.filter((item) => item !== key) : [...on, key];
    if (next.length === 0) return;
    setChosen(next);
  };
  // The button waits until the organization in the path is known, so the pick always names it.
  const start = () => {
    if (!organization) return;
    pick.mutate({ organizationId: organization.id, key: entry.key, input: { name: "", strategies: on, harness: runsOn, team: team.kind === "new" ? { kind: "new", name: team.name.trim() } : team } }, { onSuccess: (made) => router.push(teamHref(made.organizationSlug, made.teamSlug, "waiting")) });
  };

  return (
    <Shell>
      <OrganizationBar organization={organization} />
      <nav aria-label={t("breadcrumb")} className="mt-8 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]">
        <Link href={catalogHref(organizationSlug)} className="text-muted-foreground hover:text-foreground">
          {t("solutions")}
        </Link>
        <ChevronRight className="size-3 text-muted-foreground" aria-hidden />
        <Link href={catalogHref(organizationSlug, entry.identity.category)} className="text-primary hover:underline">
          {t(`category.${entry.identity.category}`)}
        </Link>
      </nav>

      <header className="mt-5">
        <h1 className="text-[38px] font-semibold leading-[1.08] tracking-[-0.03em] text-foreground">{entry.identity.name}</h1>
        <p className="mt-3 max-w-[56ch] text-[14.5px] leading-[1.55] text-muted-foreground">{entry.identity.oneLine}</p>
        {/* The team, as chips. One per role the solution declares, whatever is switched on. */}
        <ul className="mt-6 flex flex-wrap gap-2">
          {entry.roles.map((role, at) => (
            <li key={role.key} className="flex items-center gap-2 rounded-full border border-border bg-card py-1.5 pl-3 pr-3.5 text-[12.5px] text-foreground shadow-sm">
              <span className={cn("size-[6px] rounded-full", ROLE_DOTS[at % ROLE_DOTS.length])} aria-hidden />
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
        <section className="mt-10">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t("reportsHeading")}</h2>
          <ul className="mt-3 grid overflow-hidden rounded-lg border border-border bg-card shadow-sm sm:grid-cols-3">
            {entry.reports.map((report) => (
              <li key={report.name} data-testid="solution-number" className="border-b border-border p-5 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
                <div className="text-[17px] font-semibold leading-tight tracking-[-0.015em] text-foreground">{report.name}</div>
                {/* What the team does about the number. A metric name alone says nothing to somebody deciding. */}
                {report.does ? <p className="mt-2 text-[13px] leading-[1.55] text-muted-foreground">{report.does}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* How it runs. The switches are the point: the team the pick hires is the team this leaves on. */}
      {entry.strategies.length > 0 ? (
        <section className="mt-16 grid gap-10 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">{t("operatingEyebrow")}</div>
            <h2 className="mt-3 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em] text-foreground text-balance">{t("operatingHeading")}</h2>
            <p className="mt-3 text-[13.5px] leading-[1.55] text-muted-foreground">{t("operatingDetail")}</p>
            <p className="mt-7 flex items-baseline gap-2 text-[13px] text-muted-foreground">
              <span className="text-[34px] font-semibold leading-none tabular-nums text-foreground">{tally.strategiesOn}</span>
              <span className="text-[34px] font-semibold leading-none tabular-nums text-muted-foreground/40">/{tally.strategiesTotal}</span>
              {t("strategiesActive")}
            </p>
          </div>

          <ul className="flex flex-col">
            {entry.strategies.map((strategy, at) => (
              <StrategyRow
                key={strategy.key}
                strategy={strategy}
                number={at + 1}
                agents={strategy.roles.map((key) => entry.roles.find((role) => role.key === key)?.title ?? key)}
                on={on.includes(strategy.key)}
                lastOn={on.length === 1 && on[0] === strategy.key}
                onToggle={() => toggleStrategy(strategy.key)}
                t={t}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {/* What the team runs on. The install detects it; this says which one the pick takes. */}
      <section className="mt-16 grid gap-10 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">{t("runsOn.eyebrow")}</div>
          <h2 className="mt-3 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em] text-foreground text-balance">{t("runsOn.title")}</h2>
          <p className="mt-3 text-[13.5px] leading-[1.55] text-muted-foreground">{t("runsOn.detail")}</p>
        </div>
        <RunsOn companyId={organization?.id ?? ""} value={runsOn} onChange={setRunsOn} roleModels={entry.roles.flatMap((role) => role.models)} />
      </section>

      {/* What the team connects: each read slot by kind, with the tools of the kind. Then the homes the lead picks. */}
      {tally.connections.length + entry.deliveries.length > 0 || mayBeSuggested ? (
        <section className="mt-16 grid gap-10 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div>
            <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-0.025em] text-foreground text-balance">{t("connectsHeading")}</h2>
            <p className="mt-3 text-[13.5px] leading-[1.55] text-muted-foreground">{t("connectsDetail")}</p>
            {mayBeSuggested ? <p className="mt-3 text-[13.5px] leading-[1.55] text-muted-foreground">{t("connectsSuggested")}</p> : null}
          </div>
          <ul className="flex flex-col">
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
       * The end of the page, and it says two different things.
       *
       * Running already: this organization has the team, and the only thing left is the way to it.
       * Not running: what the button is about to build, and what it will still need from a person.
       */}
      <section className="mt-16 rounded-lg border border-border bg-card p-8 shadow-sm">
        {/* The team the function joins. Above the button, because the button builds into it. */}
        <TeamChoice teams={teamOptions} defaultName={defaultTeamName(entry.identity.category)} value={team} onChange={setTeamChosen} className="mb-8 border-b border-border pb-8" />
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">{running.length > 0 ? t("alreadyRunning", { count: running.length }) : t("yourTeam")}</div>
            <p className="mt-2 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
              {tally.agents === 0
                ? t("nothingSelected")
                : harnessName
                  ? t("teamLine", { agents: tally.agents, harness: harnessName })
                  : t("teamLinePlain", { agents: tally.agents })}
            </p>
            {/* What setup asks of the person, by kind. "One thing needs you" said nothing about what. */}
            <p className="mt-2 text-[13.5px] leading-[1.55] text-muted-foreground">
              {asks + required === 0 ? t("setupNeedsNothing") : t("setupNeeds", { asks, required, both: asks > 0 && required > 0 ? "yes" : "no" })}
            </p>
            {later > 0 ? <p className="mt-1 text-[13.5px] leading-[1.55] text-muted-foreground">{t("setupLater", { count: later })}</p> : null}
            {homes > 0 ? <p className="mt-1 text-[13.5px] leading-[1.55] text-muted-foreground">{t("homesLine", { homes })}</p> : null}
            {entry.firstOutputWithin ? <p className="mt-1 text-[13.5px] leading-[1.55] text-muted-foreground">{t("firstOutput", { when: entry.firstOutputWithin })}</p> : null}
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2">
            <Button variant="gradient" size="lg" disabled={tally.agents === 0 || !organization || !teamNamed || pick.isPending} onClick={start}>
              {pick.isPending ? t("settingUp") : t("setUpThisProcess")}
              <ArrowRight aria-hidden />
            </Button>
            {/*
             * A way to what exists already, under the button rather than in place of it.
             *
             * The link names the act. A team's name is whatever the pick was given, so a control reading "Go to
             * Generated Genius AI" tells a person nothing about where it goes.
             */}
            {running.length > 0 ? (
              <Link href={functionHref(organization?.slug ?? "", running[0]!.slug)} className="text-center text-[12.5px] text-muted-foreground hover:text-foreground">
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
      <div className="mx-auto w-full max-w-[1180px] px-6 py-12">{children}</div>
    </div>
  );
}

/**
 * One read slot: the kind, why the team reads it, and the tools of the kind with their ways.
 *
 * The page draws no Connect button. Nothing is installed yet. With no organization, the slot shows the kind alone.
 */
/**
 * One read slot. A required slot is needed to start. A recommended one is optional: the row says what it unlocks
 * and what the team does until the person connects it. The page lists no suggested slot.
 */
function ReadSlot({ slot, companyId, t }: { slot: SolutionConnection; companyId: string | null; t: ReturnType<typeof useTranslations<"catalog">> }) {
  const tools = useKindTools(companyId ?? "", slot.kind, slot.suggested, { enabled: companyId !== null });
  const label = findKind(slot.kind)?.label ?? slot.label;
  const optional = slot.level !== "required";
  return (
    <li data-testid={`read-slot-${slot.key}`} className="border-t border-border py-6 last:border-b">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">{label}</h3>
        <span className={cn("text-[11px] font-semibold uppercase tracking-[0.12em]", optional ? "text-muted-foreground" : "text-primary")}>{optional ? t("levelRecommended") : t("levelRequired")}</span>
      </div>
      <p className="mt-1.5 max-w-[62ch] text-[13.5px] leading-[1.55] text-muted-foreground">{slot.purpose}</p>
      {optional ? (
        <>
          <p className="mt-1 max-w-[62ch] text-[13.5px] leading-[1.55] text-muted-foreground">{t("slotUnlocks", { unlocks: slot.unlocks })}</p>
          {slot.fallback.trim() ? <p className="mt-1 max-w-[62ch] text-[13.5px] leading-[1.55] text-muted-foreground">{t("slotFallback", { fallback: slot.fallback })}</p> : null}
        </>
      ) : null}
      {companyId !== null && tools.data ? (
        <ul className="mt-4 flex flex-col gap-4">
          {tools.data.tools.map((tool) => (
            <li key={tool.identity} className="flex flex-col gap-2">
              <div className="flex items-center gap-2.5">
                <ConnectorLogo slug={tool.identity} name={tool.name} logo={tool.logo} size={24} />
                <span className="text-[13.5px] font-medium text-foreground">{tool.name}</span>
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
    <li data-testid={`delivery-${delivery.key}`} className="border-t border-border py-6 last:border-b">
      <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">{delivery.label}</h3>
      <p className="mt-1.5 max-w-[62ch] text-[13.5px] leading-[1.55] text-muted-foreground">{t("deliveryLine", { kind: delivery.kinds.map((kind) => findKind(kind)?.label ?? kind).join(" or ") })}</p>
      <p className="mt-1 max-w-[62ch] text-[13.5px] leading-[1.55] text-muted-foreground">{delivery.purpose}</p>
      <p className="mt-1 max-w-[62ch] text-[13.5px] leading-[1.55] text-muted-foreground">{t("deliveryFallback")}</p>
    </li>
  );
}

function StrategyRow({
  strategy,
  number,
  agents,
  on,
  lastOn,
  onToggle,
  t,
}: {
  strategy: SolutionStrategy;
  number: number;
  /** The roles this line of work needs, by title. Which agents do which part is why somebody reads this. */
  agents: readonly string[];
  on: boolean;
  /** The only one left on. Its switch stays on, because a function with no line of output has nothing to make. */
  lastOn: boolean;
  onToggle: () => void;
  t: ReturnType<typeof useTranslations<"catalog">>;
}) {
  return (
    <li data-testid="strategy" data-on={on} className={cn("flex gap-6 border-t border-border py-7 transition-opacity last:border-b", on ? null : "opacity-50")}>
      <span className="font-mono text-[26px] font-semibold leading-none tabular-nums text-primary">{String(number).padStart(2, "0")}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">{strategy.name}</h3>
            <p className="mt-1.5 max-w-[62ch] text-[13.5px] leading-[1.55] text-muted-foreground">{strategy.description}</p>
            {/* Who does this part. The chips at the top are the whole team; these are the ones this line needs. */}
            <ul className="mt-3.5 flex flex-wrap gap-1.5">
              {agents.map((title) => (
                <li key={title} className="rounded-full bg-muted px-2.5 py-1 text-[11.5px] text-muted-foreground">
                  {title}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Switch checked={on} disabled={lastOn} onCheckedChange={onToggle} aria-label={t("includeStrategy", { name: strategy.name })} />
            {lastOn ? <span className="text-[11px] text-muted-foreground">{t("keepOne")}</span> : null}
          </div>
        </div>

      </div>
    </li>
  );
}

