"use client";

import { ArrowLeft, LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import { traitsOfPreset } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useInstantiateSolution, useSolution } from "@/lib/api/solutions";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { functionHref, teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { ConnectorSlots } from "@/components/catalog/connector-slots";
import { cadenceLine } from "@/components/catalog/solution-lines";

/**
 * One solution, before anybody picks it.
 *
 * It says what the pick will do: who it hires, what it installs, what it needs connected, what it starts on
 * day one, and what it waits on a person for. Every line comes from a part the solution declares, so a screen
 * never promises work the solution did not write down.
 */
export function SolutionDetail({ solutionKey }: { solutionKey: string }) {
  const company = useCompany();
  const t = useTranslations("catalog");
  // The numbers keep the words the business function page uses, so one number reads the same on both screens.
  const tn = useTranslations("businessFunction");
  const ts = useTranslations("stops");
  const router = useRouter();
  const solution = useSolution(solutionKey);
  const functions = useBusinessFunctions(company.id);
  const teams = useTeams(company.id);
  const pick = useInstantiateSolution(company.id);
  const back = `/c/${company.slug}/catalog`;

  if (solution.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (solution.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={solution.error} onRetry={solution.refetch} />
      </PageContainer>
    );
  }
  if (!solution.data) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <EmptyState icon={LayoutGrid} title={t("notFound")} description={t("notFoundDetail")} />
      </PageContainer>
    );
  }

  const entry = solution.data;
  const running = functions.data?.items.find((fn) => fn.solutionKey === entry.key) ?? null;
  const traits = traitsOfPreset(entry.behavesLike);
  const cadence = cadenceLine(t, entry.promises);
  const agents = entry.roles.reduce((total, role) => total + role.count, 0);

  /** Picking it goes to the queue of the team it just made, which is where the setup work items wait. */
  const onPick = () => {
    pick.mutate(
      { key: entry.key, input: { name: "" } },
      {
        onSuccess: async (made) => {
          const refreshed = await teams.refetch();
          const team = refreshed.data?.items.find((candidate) => candidate.id === made.teamId);
          router.push(team ? teamHref(company.slug, team.slug, "waiting") : `/c/${company.slug}/waiting`);
        },
      },
    );
  };

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: entry.identity.name }]} />

      <Link href={back} className="flex w-fit items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden />
        {t("backToCatalog")}
      </Link>

      <header>
        <h2 className="text-[22px] font-semibold text-foreground">{entry.identity.name}</h2>
        <p className="mt-1 max-w-[62ch] text-[14px] text-muted-foreground">{entry.identity.oneLine}</p>
        <p className="mt-2 text-[12px] text-muted-foreground">
          {t("forWho")}: {entry.identity.forWho}
        </p>
        <p className="mt-1 text-[12px] text-muted-foreground">{[cadence, t("agents", { count: agents })].filter((part): part is string => part !== null).join(" · ")}</p>
      </header>

      {/* Absent, not empty: a solution that produces nothing was never going to fill a gallery or a review. */}
      {entry.produces.length > 0 ? (
        <Section title={t("produces")}>
          <p className="text-[13px] text-foreground">{entry.produces.map((type) => type.label).join(", ")}</p>
          {traits.reviewableOutput ? <p className="mt-1 text-[12px] text-muted-foreground">{t("reviewed")}</p> : null}
        </Section>
      ) : null}

      <Section title={t("theNumbers")}>
        {entry.reports.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("reportsNothing")}</p>
        ) : (
          <>
            <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
              {entry.reports.map((report) => (
                <li key={report.name} data-testid="solution-number" className="bg-card p-3">
                  <div className="text-[13px] font-medium text-foreground">{report.name}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground">{tn(`neverRead.${report.source}`, { from: report.from })}</div>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-muted-foreground">{t("noNumbersYet")}</p>
          </>
        )}
      </Section>

      <Section title={t("willHire")}>
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {entry.roles.map((role) => (
            <li key={role.key} data-testid="solution-role" className="px-4 py-3">
              <div className="text-[13px] font-medium text-foreground">
                {role.title} <span className="font-normal text-muted-foreground">{t("roleCount", { count: role.count })}</span>
              </div>
              <p className="mt-0.5 text-[12px] text-muted-foreground">{role.job}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={t("willInstall")}>
        {entry.skills.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("noSkills")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {entry.skills.map((skill) => (
              <li key={skill.slug} data-testid="solution-skill" className="flex flex-wrap items-baseline gap-x-2 px-4 py-2.5">
                <span className="text-[13px] text-foreground">{skill.slug}</span>
                <span className="text-[12px] text-muted-foreground">{t("skillFor", { roles: skill.roles.map((key) => entry.roles.find((role) => role.key === key)?.title ?? key).join(", ") })}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t("needsConnected")}>
        {entry.startingWork.connections.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("noConnections")}</p> : <ConnectorSlots connections={entry.startingWork.connections} />}
      </Section>

      <Section title={t("dayOne")}>
        {entry.startingWork.asks.length === 0 && entry.startingWork.begins.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("noStartingWork")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {entry.startingWork.asks.map((ask) => (
              <li key={ask.key} data-testid="starting-ask" className="px-4 py-3">
                <div className="text-[13px] font-medium text-foreground">{ask.title}</div>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  {t("asksYou")}
                  {ask.blocks ? ` · ${t("blocksTheWork")}` : ""}
                </p>
              </li>
            ))}
            {entry.startingWork.begins.map((begin) => (
              <li key={begin.key} data-testid="starting-work" className="px-4 py-3">
                <div className="text-[13px] font-medium text-foreground">{begin.title}</div>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  {t("theTeamStarts")} · {t("ownedBy", { role: entry.roles.find((role) => role.key === begin.ownerRole)?.title ?? begin.ownerRole })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t("stopsAt")}>
        {entry.stopsAt.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("noStops")}</p>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {entry.stopsAt.map((stop) => (
                <li key={stop.key} data-testid="solution-stop" className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-2.5">
                  <span className="text-[13px] text-foreground">{stop.act}</span>
                  <span className="text-[12px] text-muted-foreground">
                    {t("stopSetting", { setting: ts(`lowerWord.${stop.startsAt}`) })} ·{" "}
                    {stop.canLoosenTo.length === 0 ? ts("neverLoosens") : ts("loosensTo", { settings: stop.canLoosenTo.map((setting) => ts(`lowerWord.${setting}`)).join(", ") })}
                  </span>
                </li>
              ))}
            </ul>
            {/* P5 wrote the stop record and the offer, so the screen can promise this. */}
            <p className="mt-2 text-[12px] text-muted-foreground">{t("canLoosen")}</p>
          </>
        )}
      </Section>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-4">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-foreground">{running ? t("alreadyRunning", { name: running.name }) : t("pick")}</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">{t("pickSub")}</p>
        </div>
        {running ? (
          <Button asChild>
            <Link href={functionHref(company.slug, running.slug)}>{t("openFunction", { name: running.name })}</Link>
          </Button>
        ) : (
          <Button onClick={onPick} disabled={pick.isPending}>
            {pick.isPending ? t("picking") : t("pick")}
          </Button>
        )}
      </div>
    </PageContainer>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
