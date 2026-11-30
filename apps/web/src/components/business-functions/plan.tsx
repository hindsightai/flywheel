"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ApprovePayload, type Actor, type BusinessFunction, type BusinessFunctionPlan } from "@hindsight-os/shared";
import { SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { usePlan } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useMe } from "@/lib/api/me";
import { useTask } from "@/lib/api/tasks";
import { formatDateTime, formatDay } from "@/lib/format";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { planHref } from "@/components/nav-items";
import { planSections } from "@/lib/plan-sections";

export { planHref };

export { planSections };

const SUMMARY_CHARS = 320;

/** Markdown as one line of plain text: no list marks, no emphasis, a link as its words. */
function plainLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
    .replace(/^#+\s+/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .trim();
}

/**
 * The summary of the plan: the first lines of its first section that has text, as plain text.
 *
 * Part F: the plan has no fixed headings, so the heading does not matter. A long section ends in an ellipsis.
 */
export function planSummary(body: string): string {
  const section = planSections(body).find((candidate) => candidate.text !== "");
  if (!section) return "";
  const text = section.text.split("\n").map(plainLine).filter(Boolean).join(" ");
  if (text.length <= SUMMARY_CHARS) return text;
  const cut = text.slice(0, SUMMARY_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), SUMMARY_CHARS / 2)).trimEnd()}…`;
}

/**
 * Where "Read the plan" goes. While a plan request waits, it opens the request's task on the plan, where the
 * decision bar is. Every other time, it opens the plan page. One rule for every link to the plan.
 */
export function usePlanReadHref(fn: Pick<BusinessFunction, "slug">, plan: BusinessFunctionPlan | undefined): string {
  const company = useCompany();
  const request = plan?.request ?? null;
  const pending = request?.status === "pending";
  // The request carries its task's id. The task page opens by identifier.
  const task = useTask(company.id, request?.taskId ?? "", { enabled: pending });
  if (pending && task.data && plan?.document) return `/c/${company.slug}/tasks/${task.data.identifier}?document=${plan.document.id}`;
  return planHref(company.slug, fn.slug);
}

/** Who wrote a revision: the agent's name, "You" for the person who reads the page. */
export function useAuthorLabel(companyId: string) {
  const t = useTranslations("plan");
  const agentLabel = useAgentLabel(companyId);
  const me = useMe();
  return (author: Actor | null): string => {
    if (!author) return t("someone");
    if (author.kind === "agent") return agentLabel({ id: author.id }) ?? t("anAgent");
    if (author.kind === "system") return t("system");
    return me.data?.user.id === author.id ? t("you") : t("someone");
  };
}

/**
 * Whether the person accepted the plan, in one line. A pending request links to its task.
 *
 * A request that waits comes first: a plan accepted once can wait for the person again after a revision.
 */
export function PlanState({ plan, changes }: { plan: BusinessFunctionPlan; changes?: ReactNode }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const request = plan.request;
  const pending = request?.status === "pending";
  // The request carries its task's id. The task page opens by identifier.
  const task = useTask(company.id, request?.taskId ?? "", { enabled: pending });
  const current = plan.document?.currentRevision.revisionNumber ?? null;

  if (pending) {
    return (
      <p data-testid="plan-state" data-state="waiting" className="text-[12.5px] text-warning-text">
        {t("waiting")}{" "}
        {task.data ? (
          <Link href={plan.document ? `/c/${company.slug}/tasks/${task.data.identifier}?document=${plan.document.id}` : `/c/${company.slug}/tasks/${task.data.identifier}`} className="text-primary hover:underline">
            {t("openRequest")}
          </Link>
        ) : null}
      </p>
    );
  }
  if (request?.status === "change_requested") {
    return (
      <p data-testid="plan-state" data-state="change" className="text-[12.5px] text-muted-foreground">
        {t("changeAsked")}
      </p>
    );
  }
  if (plan.acceptedAt) {
    const older = plan.acceptedRevisionNumber !== null && current !== null && plan.acceptedRevisionNumber !== current;
    if (!older) {
      return (
        <p data-testid="plan-state" data-state="accepted" className="text-[12.5px] text-success-text">
          {t("accepted", { date: formatDay(plan.acceptedAt) })}
        </p>
      );
    }
    // The team works to a plan the person has not read since it changed. The line says so, with the way to the changes.
    return (
      <p data-testid="plan-state" data-state="changed" className="text-[12.5px] text-warning-text">
        {t("changedSinceAccepted", { count: current! - plan.acceptedRevisionNumber!, date: formatDay(plan.acceptedAt) })} {changes}
      </p>
    );
  }
  return (
    <p data-testid="plan-state" data-state="open" className="text-[12.5px] text-muted-foreground">
      {t("notAccepted")}
    </p>
  );
}

/**
 * The first sentence of a reason. The lead writes a long reason for the record. The line keeps the part a person
 * reads first, and the plan page keeps the whole reason in History.
 */
export function firstSentence(text: string): string {
  const match = /^(.+?[.!?])(\s|$)/s.exec(text.trim());
  return match ? match[1]! : text.trim();
}

/** The way from a changed plan to what changed since the person accepted it. */
function SeeChanges({ fn }: { fn: Pick<BusinessFunction, "slug"> }) {
  const company = useCompany();
  const t = useTranslations("plan");
  return (
    <Link href={`${planHref(company.slug, fn.slug)}?changes=accepted`} className="font-medium text-primary hover:underline">
      {t("seeChanges")}
    </Link>
  );
}

/**
 * True when the person decided on a revision of the plan: accepted one, or asked for a change to one. Before that
 * the person saw no earlier plan, so nothing changed for them, also when the lead wrote the plan several times.
 */
export function decidedOnARevision(plan: BusinessFunctionPlan): boolean {
  if (plan.acceptedRevisionNumber !== null || plan.request?.status === "change_requested") return true;
  const subject = ApprovePayload.safeParse(plan.request?.payload).data?.subject;
  return subject?.kind === "plan" && subject.previousRevisionNumber !== null;
}

/**
 * The last change in one line: when, who made it, then its reason. A revision number meant nothing to the person.
 * Before the person decided on a revision, the line says who wrote the plan and when, then the lead's note as it is.
 */
export function LastRevision({ plan }: { plan: BusinessFunctionPlan }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const authorLabel = useAuthorLabel(company.id);
  const revision = plan.document?.currentRevision;
  if (!revision) return null;
  const who = { author: authorLabel(revision.author), time: formatDateTime(revision.createdAt) };
  return (
    <p data-testid="plan-last-revision" className="text-[12px] text-muted-foreground">
      {decidedOnARevision(plan) ? (
        <>
          {t("lastChange", who)} {revision.summary ? t("reason", { reason: firstSentence(revision.summary) }) : t("noReason")}
        </>
      ) : (
        <>
          {t("written", who)} {revision.summary ? firstSentence(revision.summary) : null}
        </>
      )}
    </p>
  );
}

/**
 * The plan block at the top of a business function's page, as `mocks/catalog.html` draws "The plan".
 *
 * The summary, whether the person accepted it, the last revision and its reason, and "Read the plan". Before the
 * lead writes the first revision, one line says that the lead is writing it.
 */
export function PlanBlock({ fn, label = true }: { fn: BusinessFunction; label?: boolean }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const errorMessage = useApiErrorMessage();
  const plan = usePlan(company.id, fn.id);
  const readHref = usePlanReadHref(fn, plan.data);

  return (
    <section className="flex flex-col gap-3" data-testid="plan-block">
      {label ? <SectionLabel>{t("title")}</SectionLabel> : null}
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
        {plan.isPending ? <p className="text-[13px] text-muted-foreground">{t("loading")}</p> : null}
        {plan.error ? (
          <p role="alert" className="text-[13px] text-danger-text">
            {errorMessage(plan.error)}
          </p>
        ) : null}
        {plan.data && !plan.data.document ? (
          <p data-testid="plan-none" className="text-[13px] text-muted-foreground">
            {t("writing")}
          </p>
        ) : null}
        {plan.data?.document ? (
          <>
            <p data-testid="plan-summary" className="line-clamp-3 text-[13px] leading-[19px] text-foreground">
              {planSummary(plan.data.document.currentRevision.body) || t("noSummary")}
            </p>
            <PlanState plan={plan.data} changes={<SeeChanges fn={fn} />} />
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border pt-2">
              <LastRevision plan={plan.data} />
              <Link href={readHref} className="shrink-0 text-[12.5px] font-medium text-primary hover:underline">
                {t("read")}
              </Link>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The plan at the top of a business function's page, as the guide of 2026-11-02 draws it.
 *
 * A band on the left carries the current revision's number. Then whether the person accepted it, the summary,
 * the last revision and its reason in one box, and "Read the plan". Before the lead writes the first revision,
 * one line says that the lead is writing it.
 */
export function PlanHero({ fn }: { fn: BusinessFunction }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const errorMessage = useApiErrorMessage();
  const plan = usePlan(company.id, fn.id);
  const readHref = usePlanReadHref(fn, plan.data);
  const revision = plan.data?.document?.currentRevision ?? null;

  return (
    <section data-testid="plan-block" className="flex overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div data-testid="plan-band" className="flex w-16 shrink-0 flex-col items-center gap-3 bg-primary py-5 text-primary-foreground sm:w-20">
        <span className="text-[24px] font-semibold tabular-nums">{revision ? String(revision.revisionNumber).padStart(2, "0") : "–"}</span>
        <span className="h-8 w-px bg-primary-foreground/40" aria-hidden />
        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] [writing-mode:vertical-rl]">{t("band")}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("currentPlan")}</span>
          {plan.data?.document ? <PlanState plan={plan.data} changes={<SeeChanges fn={fn} />} /> : null}
        </div>
        {plan.isPending ? <p className="text-[13px] text-muted-foreground">{t("loading")}</p> : null}
        {plan.error ? (
          <p role="alert" className="text-[13px] text-danger-text">
            {errorMessage(plan.error)}
          </p>
        ) : null}
        {plan.data && !plan.data.document ? (
          <p data-testid="plan-none" className="text-[14px] text-muted-foreground">
            {t("writing")}
          </p>
        ) : null}
        {plan.data?.document && revision ? (
          <>
            <p data-testid="plan-summary" className="line-clamp-3 text-[15px] leading-6 text-foreground">
              {planSummary(revision.body) || t("noSummary")}
            </p>
            <div data-testid="plan-why" className="flex flex-col gap-1 rounded-lg bg-muted/60 px-4 py-3">
              {decidedOnARevision(plan.data) ? <span className="text-[12px] font-semibold text-foreground">{t("whyChanged")}</span> : null}
              <LastRevision plan={plan.data} />
            </div>
            <div className="flex justify-end">
              <Link href={readHref} className="text-[12.5px] font-medium text-primary hover:underline">
                {t("read")}
              </Link>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
