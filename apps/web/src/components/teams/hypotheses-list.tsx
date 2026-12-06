"use client";

import { useTranslations } from "next-intl";
import type { ExperimentRead, FunctionProgress, Hypothesis, HypothesisStatus } from "@hindsight-os/shared";
import { ExperimentResults } from "@/components/business-functions/experiments-list";
import { Link } from "@/i18n/navigation";
import { formatCalendarDay } from "@/lib/format";
import { useCompany } from "@/components/company-context";

const ORDER: readonly HypothesisStatus[] = ["testing", "proposed", "held", "failed", "dropped"];

/** A goal or test may already be running while the proposal still has its original label. */
export function isTesting(row: Hypothesis, progress?: FunctionProgress): boolean {
  return row.status === "testing" || (row.status === "proposed" && Boolean(
    progress?.runningHypothesisTests?.some(test => test.hypothesisId === row.id)
    || progress?.goals.some(goal => goal.hypothesisId === row.id && goal.status === "active")
  ));
}

export function HypothesesList({ hypotheses, progress, experiments, compactIdeas = false }: {
  hypotheses: readonly Hypothesis[];
  progress?: FunctionProgress;
  experiments?: readonly ExperimentRead[] | undefined;
  compactIdeas?: boolean;
}) {
  const t = useTranslations("outcome.hypotheses");
  const company = useCompany();
  const groups = ORDER.map((status) => ({ status, rows: hypotheses.filter((row) => (isTesting(row, progress) ? "testing" : row.status) === status) })).filter((group) => group.rows.length > 0);
  const review = progress?.latestStrategyReview;
  return (
    <div data-testid="hypotheses" className="flex min-w-0 flex-col gap-4">
      {groups.length === 0 && <p className="text-sm text-muted-foreground">{t("none")}</p>}
      {review && !compactIdeas && <Link className="self-start text-sm text-primary hover:underline" href={`/c/${company.slug}/tasks/${review.identifier}`}>{t("review")} · {review.identifier}</Link>}
      {groups.map(({ status, rows }) => (
        <div key={status} data-testid="hypothesis-group" data-status={status}>
          <h3 className={compactIdeas && status === "testing" ? "sr-only" : "mb-2 text-sm font-medium text-muted-foreground"}>{t(`status.${status}`)}</h3>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {rows.map((row) => {
              const measure = progress?.measures.find(item => item.key === row.measureKey)?.name ?? row.measureKey;
              const tests = progress?.runningHypothesisTests?.filter(test => test.hypothesisId === row.id);
              const goals = progress?.goals.filter(goal => goal.hypothesisId === row.id) ?? [];
              const linkedExperiments = experiments?.filter(test => test.hypothesisId === row.id) ?? [];
              const body = <div className="mt-2 space-y-2">
                  <p className="max-w-prose"><span className="font-medium">{t("expected", { measure, direction: t(row.expected.direction) })}</span> · {row.expected.size}</p>
                  <p className="text-xs text-muted-foreground">{t("by", { day: formatCalendarDay(row.expected.showsBy) })}</p>
                  {tests?.map((test, index) => <p key={index}>{t("test", { title: test.title, day: formatCalendarDay(test.reviewOn) })}</p>)}
                  {goals.map(goal => <div key={goal.id}>
                    <p>{t("goal", { status: goal.status, measure: progress?.measures.find(m => m.key === goal.measureKey)?.name ?? goal.measureKey, target: goal.target, day: formatCalendarDay(goal.endOn) })}</p>
                    {goal.current !== null && <p className="text-sm text-muted-foreground">{t("currentReading", { value: goal.current })}</p>}
                  </div>)}
                  {tests?.length === 0 && !goals.length && (status === "proposed" || status === "testing") && <p className="text-xs text-muted-foreground">{t("noTest")}</p>}
                  {row.decision && <p className="max-w-prose"><strong>{t("decision")}</strong> · {row.decision}{row.decidedOn && <span className="text-muted-foreground"> · {formatCalendarDay(row.decidedOn)}</span>}</p>}
                  <ExperimentResults items={linkedExperiments} />
                  <details>
                    <summary className="w-fit cursor-pointer rounded-sm text-sm text-primary hover:underline focus-visible:outline">{t("details", { count: row.evidence.length })}</summary>
                    <div className="mt-3 max-w-prose space-y-3 border-l border-border pl-4">
                      <p>{row.statement}</p>
                      {row.evidence.length ? <>
                        <h5 className="font-medium">{t("evidence")}</h5>
                        <ul className="space-y-2">{row.evidence.map(link => <li key={`${link.kind}:${link.ref}`}><span className="text-muted-foreground">{t(`evidenceKind.${link.kind}`)} · </span>{link.note || link.ref}</li>)}</ul>
                      </> : <p className="text-muted-foreground">{t("noEvidence")}</p>}
                    </div>
                  </details>
              </div>;
              return (
                <li key={row.id} data-testid="hypothesis-row" className="px-4 py-3 text-sm break-words">
                  {compactIdeas && status !== "testing" ? <details>
                    <summary className="cursor-pointer font-medium">{row.title}</summary>
                    {body}
                  </details> : <><h4 className="max-w-prose font-semibold">{row.title}</h4>{body}</>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
