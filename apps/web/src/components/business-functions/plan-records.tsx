"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, SectionLabel, Skeleton } from "@hindsight-os/ui";
import { useFunctionRecords } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { formatCalendarDay, formatCount } from "@/lib/format";
import { useCompany } from "@/components/company-context";
import { agentsHref } from "@/components/nav-items";

/**
 * Plan 2026-11-24, Task G3: the team's records, under the plan. The lead reads the same records in its prompt, so the
 * plan does not copy them. An agent and a routine link to their pages. A goal, a test and a hypothesis have no page of
 * their own, so they show with no link. A list with no items is left out, and the block with no records.
 */
export function PlanRecords({ functionId, teamSlug }: { functionId: string; teamSlug: string | null }) {
  const company = useCompany();
  const t = useTranslations("planRecords");
  const ts = useTranslations("outcome.hypotheses.status");
  const errorMessage = useApiErrorMessage();
  const records = useFunctionRecords(company.id, functionId);

  if (records.isPending) return <Skeleton className="h-24 w-full rounded-lg" />;
  if (records.error) {
    return (
      <p role="alert" className="text-[12px] text-danger-text">
        {t("loadFailed")} {errorMessage(records.error)}
      </p>
    );
  }
  const { goals, agents, routines, experiments, hypotheses } = records.data;
  if (goals.length + agents.length + routines.length + experiments.length + hypotheses.length === 0) return null;

  const agentHref = (id: string) => `${agentsHref(company.slug, teamSlug ?? undefined)}/${id}`;

  return (
    <section data-testid="plan-records" aria-labelledby="plan-records-title" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 id="plan-records-title" className="text-[15px] font-semibold text-foreground">
          {t("records")}
        </h3>
        <p className="text-[12px] text-muted-foreground">{t("note")}</p>
      </header>

      <RecordGroup name="goals" title={t("goals")} count={goals.length}>
        {goals.map((goal) => (
          <Row key={goal.id} title={<span className="tabular-nums">{t("goalTarget", { measure: goal.measureKey, target: formatCount(goal.target), date: formatCalendarDay(goal.endOn) })}</span>} detail={goal.approach} />
        ))}
      </RecordGroup>

      <RecordGroup name="agents" title={t("agents")} count={agents.length}>
        {agents.map((agent) => (
          <Row key={agent.id} title={<RecordLink href={agentHref(agent.id)}>{agent.name}</RecordLink>} side={agent.stages.length > 0 ? t("owns", { stages: agent.stages.join(", ") }) : t("ownsNone")} />
        ))}
      </RecordGroup>

      <RecordGroup name="routines" title={t("routines")} count={routines.length}>
        {routines.map((routine) => (
          <Row
            key={routine.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <RecordLink href={`/c/${company.slug}/routines/${routine.id}`}>{routine.name}</RecordLink>
                {routine.enabled ? null : <Badge variant="neutral">{t("off")}</Badge>}
              </span>
            }
            detail={routine.skills.length > 0 ? t("skills", { skills: routine.skills.join(", ") }) : null}
            side={
              <>
                <b className="block font-semibold text-foreground">{routine.schedule ?? t("noSchedule")}</b>
                {routine.agentName ?? t("noAgent")}
              </>
            }
          />
        ))}
      </RecordGroup>

      <RecordGroup name="experiments" title={t("experiments")} count={experiments.length}>
        {experiments.map((experiment) => (
          <Row key={experiment.id} title={experiment.question} detail={experiment.expected} side={t("reviewOn", { date: formatCalendarDay(experiment.reviewOn) })} />
        ))}
      </RecordGroup>

      <RecordGroup name="hypotheses" title={t("hypotheses")} count={hypotheses.length}>
        {hypotheses.map((hypothesis) => (
          <Row key={hypothesis.id} title={hypothesis.title} detail={hypothesis.statement} side={<Badge variant={hypothesis.status === "testing" ? "info" : "outline"}>{ts(hypothesis.status)}</Badge>} />
        ))}
      </RecordGroup>
    </section>
  );
}

/** One kind of record, under its label with the count. A list with no items draws nothing. */
function RecordGroup({ name, title, count, children }: { name: string; title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <div data-testid={`plan-records-${name}`} className="flex flex-col gap-2">
      <SectionLabel as="div" role="heading" aria-level={4} count={count}>
        {title}
      </SectionLabel>
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">{children}</ul>
    </div>
  );
}

/** One record: its name and one line under it, with what it runs on or when it is read at the side. */
function Row({ title, detail, side }: { title: ReactNode; detail?: string | null; side?: ReactNode }) {
  return (
    <li className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="text-[13px] font-medium text-foreground">{title}</div>
        {detail ? <div className="text-[12px] text-muted-foreground">{detail}</div> : null}
      </div>
      {side ? <div className="shrink-0 text-[11.5px] text-muted-foreground sm:text-right">{side}</div> : null}
    </li>
  );
}

function RecordLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-foreground underline-offset-2 hover:text-primary hover:underline">
      {children}
    </Link>
  );
}
