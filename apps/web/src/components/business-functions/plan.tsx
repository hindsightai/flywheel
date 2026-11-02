"use client";

import { useTranslations } from "next-intl";
import type { Actor, BusinessFunction, BusinessFunctionPlan } from "@hindsight-os/shared";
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

export { planHref };

/** One part of the plan: the text under one heading, or the text before the first one. */
export interface PlanSection {
  heading: string | null;
  text: string;
}

/**
 * The plan body, cut at its section headings. A lead writes them at any level from 2 to 6. The shallowest level
 * in the body cuts the sections, so a deeper heading stays inside its section.
 *
 * The `#` title line is dropped, because the page already has that heading. A body with no `##` heading is one
 * section with no heading.
 */
export function planSections(body: string): PlanSection[] {
  const lines = body.split("\n");
  // The shallowest heading below the title cuts the sections. A deeper heading stays inside its section.
  const level = Math.min(7, ...lines.map((line) => /^(#{2,6})\s/.exec(line)?.[1]?.length ?? 7));
  const sections: PlanSection[] = [{ heading: null, text: "" }];
  for (const line of lines) {
    const heading = new RegExp(`^#{${level}}\\s+(.+?)\\s*#*\\s*$`).exec(line);
    if (heading) sections.push({ heading: heading[1]!, text: "" });
    else if (/^#\s/.test(line) && sections.length === 1 && sections[0]!.text.trim() === "") continue;
    else sections[sections.length - 1]!.text += `${line}\n`;
  }
  return sections.filter((section) => section.heading !== null || section.text.trim() !== "").map((section) => ({ ...section, text: section.text.trim() }));
}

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
 * The summary of the plan: the first lines of "What we are trying to achieve", as plain text.
 *
 * A plan without that section gives the first section that has text. A long section ends in an ellipsis.
 */
export function planSummary(body: string, headings: readonly string[]): string {
  const sections = planSections(body);
  const first = headings[0]?.toLowerCase();
  const section = sections.find((candidate) => candidate.heading?.toLowerCase() === first && candidate.text !== "") ?? sections.find((candidate) => candidate.text !== "");
  if (!section) return "";
  const text = section.text.split("\n").map(plainLine).filter(Boolean).join(" ");
  if (text.length <= SUMMARY_CHARS) return text;
  const cut = text.slice(0, SUMMARY_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), SUMMARY_CHARS / 2)).trimEnd()}…`;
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
export function PlanState({ plan }: { plan: BusinessFunctionPlan }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const request = plan.request;
  const pending = request?.status === "pending";
  // The request carries its task's id. The task page opens by identifier.
  const task = useTask(company.id, request?.taskId ?? "", { enabled: pending });
  const current = plan.document?.currentRevision.revisionNumber ?? null;

  if (pending) {
    return (
      <p data-testid="plan-state" data-state="waiting" className="text-[12.5px] text-warning">
        {t("waiting")}{" "}
        {task.data ? (
          <Link href={`/c/${company.slug}/tasks/${task.data.identifier}`} className="text-primary hover:underline">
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
    return (
      <p data-testid="plan-state" data-state="accepted" className="text-[12.5px] text-success">
        {older ? t("acceptedRevision", { n: plan.acceptedRevisionNumber!, date: formatDay(plan.acceptedAt) }) : t("accepted", { date: formatDay(plan.acceptedAt) })}
      </p>
    );
  }
  return (
    <p data-testid="plan-state" data-state="open" className="text-[12.5px] text-muted-foreground">
      {t("notAccepted")}
    </p>
  );
}

/** The current revision in one line: its number, who wrote it and when, then its reason. */
export function LastRevision({ plan }: { plan: BusinessFunctionPlan }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const authorLabel = useAuthorLabel(company.id);
  const revision = plan.document?.currentRevision;
  if (!revision) return null;
  return (
    <p data-testid="plan-last-revision" className="text-[11.5px] text-muted-foreground">
      {t("lastRevision", { n: revision.revisionNumber, author: authorLabel(revision.author), time: formatDateTime(revision.createdAt) })}{" "}
      {revision.summary ? t("reason", { reason: revision.summary }) : t("noReason")}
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

  return (
    <section className="flex flex-col gap-3" data-testid="plan-block">
      {label ? <SectionLabel>{t("title")}</SectionLabel> : null}
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
        {plan.isPending ? <p className="text-[13px] text-muted-foreground">{t("loading")}</p> : null}
        {plan.error ? (
          <p role="alert" className="text-[13px] text-danger">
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
              {planSummary(plan.data.document.currentRevision.body, plan.data.headings) || t("noSummary")}
            </p>
            <PlanState plan={plan.data} />
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border pt-2">
              <LastRevision plan={plan.data} />
              <Link href={planHref(company.slug, fn.slug)} className="shrink-0 text-[12.5px] font-medium text-primary hover:underline">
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
  const revision = plan.data?.document?.currentRevision ?? null;

  return (
    <section data-testid="plan-block" className="flex overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div data-testid="plan-band" className="flex w-16 shrink-0 flex-col items-center gap-3 bg-primary py-5 text-primary-foreground sm:w-20">
        <span className="text-[24px] font-semibold tabular-nums">{revision ? String(revision.revisionNumber).padStart(2, "0") : "–"}</span>
        <span className="h-8 w-px bg-primary-foreground/40" aria-hidden />
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] [writing-mode:vertical-rl]">{t("band")}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("currentPlan")}</span>
          {plan.data?.document ? <PlanState plan={plan.data} /> : null}
        </div>
        {plan.isPending ? <p className="text-[13px] text-muted-foreground">{t("loading")}</p> : null}
        {plan.error ? (
          <p role="alert" className="text-[13px] text-danger">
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
              {planSummary(revision.body, plan.data.headings) || t("noSummary")}
            </p>
            <div data-testid="plan-why" className="flex flex-col gap-1 rounded-lg bg-muted/60 px-4 py-3">
              <span className="text-[12px] font-semibold text-foreground">{t("whyChanged")}</span>
              <LastRevision plan={plan.data} />
            </div>
            <div className="flex justify-end">
              <Link href={planHref(company.slug, fn.slug)} className="text-[12.5px] font-medium text-primary hover:underline">
                {t("read")}
              </Link>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}

/** The plan in one line, for the function card on the team page: the summary and a link to the plan. */
export function PlanLine({ fn }: { fn: BusinessFunction }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const plan = usePlan(company.id, fn.id);
  if (!plan.data) return null;
  const summary = plan.data.document ? planSummary(plan.data.document.currentRevision.body, plan.data.headings) : "";
  return (
    <div data-testid="plan-line" className="flex items-baseline gap-2 text-[12px]">
      <span className="shrink-0 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{t("title")}</span>
      <span className="min-w-0 flex-1 truncate text-foreground">{plan.data.document ? summary || t("noSummary") : t("writing")}</span>
      {plan.data.document ? (
        <Link href={planHref(company.slug, fn.slug)} className="shrink-0 text-primary hover:underline">
          {t("read")}
        </Link>
      ) : null}
    </div>
  );
}
