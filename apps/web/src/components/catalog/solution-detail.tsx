"use client";

import { useState } from "react";
import { ArrowLeft, Check, LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import { strategyIsOn, tallySolution, type Solution, type SolutionStrategy } from "@hindsight-os/shared";
import { Button, cn, Switch } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { useSolution, useStartSolution } from "@/lib/api/solutions";
import { RunsOn, type RunsOnChoice } from "@/components/catalog/runs-on";
import { useBusinessFunctions } from "@/lib/api/teams";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { functionHref, teamHref } from "@/components/nav-items";

/**
 * One process, before anybody picks it.
 *
 * `specs/mocks/catalog.html` draws this as the discovery screen: the numbers it reports, the strategies with a
 * switch on each and a live count, what it hands over in a month, then what it costs and when the first thing
 * lands.
 *
 * The switches are the point. A person shapes the team here and the pick hires exactly that, so the figure on
 * the button is the figure they get.
 */
export function SolutionDetail({ solutionKey }: { solutionKey: string }) {
  const t = useTranslations("catalog");
  const tn = useTranslations("businessFunction");
  const router = useRouter();
  const solution = useSolution(solutionKey);
  const organizations = useCompanies();
  const organization = organizations.data?.[0] ?? null;
  const functions = useBusinessFunctions(organization?.id ?? "");
  const pick = useStartSolution();
  /*
   * Which strategies are on, not which were switched off.
   *
   * A strategy can ship switched off, as long form does, so a list of exclusions could never say that somebody
   * turned it on. Null until the person touches a switch, which means each strategy's own default stands.
   */
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [withoutItems, setWithoutItems] = useState<string[]>([]);
  // Null until the person touches it, which means the machine's recommendation and each role's own model.
  const [runsOn, setRunsOn] = useState<RunsOnChoice | null>(null);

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
  const running = functions.data?.items.find((fn) => fn.solutionKey === entry.key) ?? null;
  const tally = tallySolution(entry, chosen, withoutItems);
  const on = entry.strategies.filter((strategy) => strategyIsOn(strategy, chosen)).map((strategy) => strategy.key);

  // The last one on cannot be switched off: a function with no line of output has nothing to make.
  const toggleStrategy = (key: string) => {
    const next = on.includes(key) ? on.filter((item) => item !== key) : [...on, key];
    if (next.length === 0) return;
    setChosen(next);
  };
  const toggleItem = (key: string) => setWithoutItems(withoutItems.includes(key) ? withoutItems.filter((item) => item !== key) : [...withoutItems, key]);
  const start = () => pick.mutate({ key: entry.key, input: { name: "", strategies: on, harness: runsOn } }, { onSuccess: (made) => router.push(teamHref(made.organizationSlug, made.teamSlug, "waiting")) });

  return (
    <Shell>
      <Link href="/catalog" className="flex w-fit items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden />
        {t("backToCatalog")}
      </Link>

      <header className="flex flex-wrap items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <LayoutGrid className="size-6" aria-hidden />
        </span>
        <div className="min-w-[260px] flex-1">
          <h1 className="text-[30px] font-semibold leading-tight text-foreground text-balance">{entry.identity.name}</h1>
          <p className="mt-1 max-w-[62ch] text-[14px] text-muted-foreground">{entry.identity.oneLine}</p>
        </div>
      </header>

      {/* The numbers it will report. No readings: no function runs it yet. */}
      {entry.reports.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-3">
          {entry.reports.map((report) => (
            <li key={report.name} data-testid="solution-number" className="rounded-lg border border-border bg-card p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("kpi")}</div>
              <div className="mt-1 text-[15px] font-semibold text-foreground">{report.name}</div>
              <div className="mt-1 text-[12px] text-muted-foreground">{tn(`neverRead.${report.source}`, { from: report.from })}</div>
            </li>
          ))}
        </ul>
      ) : null}

      {entry.strategies.length > 0 ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-[17px] font-semibold text-foreground">{t("strategy")}</h2>
              <p className="text-[13px] text-muted-foreground">{t("strategyHint", { count: entry.strategies.length })}</p>
            </div>
            <p data-testid="strategy-tally" className="text-[13px] text-muted-foreground">
              {t("tally", { on: tally.strategiesOn, total: tally.strategiesTotal, agents: tally.agents })}
            </p>
          </div>

          <ul className="flex flex-col gap-3">
            {entry.strategies.map((strategy) => (
              <StrategyCard
                key={strategy.key}
                strategy={strategy}
                roleTitles={titlesOf(entry, strategy)}
                on={on.includes(strategy.key)}
                lastOn={on.length === 1 && on[0] === strategy.key}
                itemOn={(label) => !withoutItems.includes(`${strategy.key}:${label}`)}
                onToggle={() => toggleStrategy(strategy.key)}
                onToggleItem={(label) => toggleItem(`${strategy.key}:${label}`)}
                t={t}
              />
            ))}
          </ul>

          {/* The label as written. The mock lower-cases "Web analytics"; a label can be a name, and "google" is wrong. */}
          {tally.connections.length > 0 ? (
            <p data-testid="needs-connections" className="text-[13px] text-muted-foreground">
              {t("needsConnections", { count: tally.connections.length, names: tally.connections.map((slot) => slot.label).join(", ") })}
            </p>
          ) : null}
        </section>
      ) : null}

      {entry.outputs.length > 0 ? (
        <section className="rounded-lg border border-border bg-card p-5">
          <h2 className="text-[15px] font-semibold text-foreground">{t("monthlyOutput")}</h2>
          <ul className="mt-2 flex flex-col divide-y divide-border">
            {entry.outputs.map((output) => (
              <li key={output.label} className="flex items-start gap-2 py-2.5">
                <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                <span className="min-w-0">
                  <span className="text-[13px] text-foreground">{output.countsAssets ? `${tally.assetsPerMonth} ${output.label}` : output.label}</span>
                  {output.detail ? <span className="block text-[12px] text-muted-foreground">{output.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* What the team runs on. The install detects it; this says which one, before the pick takes it. */}
      <section className="rounded-lg border border-border bg-card p-5">
        <h2 className="text-[15px] font-semibold text-foreground">{t("runsOn.title")}</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{t("runsOn.detail")}</p>
        <RunsOn value={runsOn} onChange={setRunsOn} className="mt-3" />
      </section>

      {/* What it costs and when the first thing lands, beside the one button that starts it. */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-primary/30 bg-primary/10 p-5">
        <div>
          <p className="text-[15px] font-semibold text-foreground">{tally.agents === 0 ? t("nothingSelected") : t("costLine", { agents: tally.agents, money: formatMoney(tally.costCents) })}</p>
          {entry.firstOutputWithin ? <p className="mt-0.5 text-[13px] text-muted-foreground">{t("firstOutput", { when: entry.firstOutputWithin })}</p> : null}
        </div>
        {running ? (
          <Link href={functionHref(organization?.slug ?? "", running.slug)} className="text-[13px] text-primary hover:underline">
            {t("openRunning", { name: running.name })}
          </Link>
        ) : (
          <Button variant="gradient" disabled={tally.agents === 0 || pick.isPending} onClick={start}>
            {pick.isPending ? t("settingUp") : t("setUpThisProcess")}
          </Button>
        )}
      </section>
    </Shell>
  );
}

/** The page's own frame. The catalog has no rail, and neither does one process inside it. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-10">{children}</div>
    </div>
  );
}

/** The role titles a strategy hires, in the solution's own words. */
function titlesOf(solution: Solution, strategy: SolutionStrategy): string {
  return strategy.roles.map((key) => solution.roles.find((role) => role.key === key)?.title ?? key).join(" · ");
}

const formatMoney = (cents: number): string => `$${(cents / 100).toFixed(0)}`;

function StrategyCard({
  strategy,
  roleTitles,
  on,
  lastOn,
  itemOn,
  onToggle,
  onToggleItem,
  t,
}: {
  strategy: SolutionStrategy;
  roleTitles: string;
  on: boolean;
  /** The only one left on. Its switch stays on, because a function with no line of output has nothing to make. */
  lastOn: boolean;
  itemOn: (label: string) => boolean;
  onToggle: () => void;
  onToggleItem: (label: string) => void;
  t: ReturnType<typeof useTranslations<"catalog">>;
}) {
  return (
    <li data-testid="strategy" data-on={on} className={cn("rounded-lg border border-border bg-card p-4 transition-opacity", on ? null : "opacity-55")}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-foreground">{strategy.name}</h3>
          <p className="mt-0.5 text-[12px] text-muted-foreground">{strategy.description}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Switch checked={on} disabled={lastOn} onCheckedChange={onToggle} aria-label={t("includeStrategy", { name: strategy.name })} />
          {lastOn ? <span className="text-[11px] text-muted-foreground">{t("keepOne")}</span> : null}
        </div>
      </div>

      {strategy.items.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {strategy.items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                disabled={!on}
                aria-pressed={on && itemOn(item.label)}
                onClick={() => onToggleItem(item.label)}
                className={cn(
                  "flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] transition-colors disabled:opacity-50",
                  on && itemOn(item.label) ? "border-primary/40 bg-primary/10 text-foreground" : "border-border text-muted-foreground",
                )}
              >
                <span className={cn("size-2 rounded-full", on && itemOn(item.label) ? "bg-primary" : "bg-muted-foreground/40")} aria-hidden />
                {item.label}
                <span className="text-muted-foreground">{item.output}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-[12px]">
        <span className="text-muted-foreground">
          {t("output")}: <b className="font-medium text-foreground">{strategy.output}</b>
        </span>
        <span className="text-muted-foreground">{roleTitles}</span>
      </div>
    </li>
  );
}
