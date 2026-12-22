"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, FunctionDashboardLifecycle } from "@hindsightai/shared";
import { Link } from "@/i18n/navigation";
import { usePipeline } from "@/lib/api/pipelines";
import { useProgress } from "@/lib/api/business-functions";
import { useCompany } from "@/components/company-context";
import { companyHref, planHref } from "@/components/nav-items";

export function FunctionKickoff({ receiving, members = [], idleTeam, fn, dashboard, leadRunning, showTaskState, currentOwner }: { receiving?: boolean; members?: string[]; idleTeam?: string | undefined; fn: BusinessFunction; dashboard: FunctionDashboardLifecycle; leadRunning: boolean; showTaskState?: boolean; currentOwner?: string | undefined }) {
  const { slug, id } = useCompany();
  const t = useTranslations("teams.kickoff");
  const { lead, plan, firstDelivery, currentTask, steps, findings, requests } = dashboard;
  const planReview = plan.status === "awaiting_approval" &&
    requests.some(request => request.verb === "approve" && request.taskIdentifier === plan.taskIdentifier);
  const status =
    planReview || (plan.status === "preparing" && requests.length > 0) ? "needsInput" :
    plan.status === "preparing" && !leadRunning ? "gettingStarted" : plan.status;
  const accepted = plan.status === "accepted";
  // A catalog type by itself does not describe an assignment.
  const typeOnly = fn.deliverableTypes.some(type => type.isDeliverable && type.label === firstDelivery);
  const headline = (accepted || showTaskState || status === "gettingStarted") &&
    (typeOnly ? fn.name : firstDelivery);
  const documentLink = (task: string, id: string) => companyHref(slug, `tasks/${task}?document=${id}`);
  const linkStyle = "text-sm font-medium text-info-text hover:underline";
  const Findings = accepted ? "details" : "div";
  const handoff = accepted && !currentTask && !requests.length && !steps.length;
  const progress = useProgress(id, handoff ? fn.id : null);
  const single = fn.deliverableTypes.length === 1 ? fn.deliverableTypes[0] : undefined;
  const pipeline = usePipeline(id, single?.pipelineId ?? "", handoff);
  const taskStatus = useTranslations("tasks.status");
  const assignment = dashboard.assignment;
  if (assignment) {
    return (
      <section className="space-y-4 rounded-xl border border-border bg-card p-6">
        <div className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
          <span>{lead?.name} · {taskStatus(assignment.status)}</span>
          <Link className={linkStyle} href={companyHref(slug, `tasks/${assignment.identifier}`)}>{t("viewTask")}</Link>
        </div>
        <h2 className="break-words text-2xl font-semibold tracking-tight">
          <Link className="hover:underline" href={companyHref(slug, `tasks/${assignment.identifier}`)}>{assignment.title}</Link>
        </h2>
        {!!assignment.brief && !requests.length && !findings.length &&
          <p className="line-clamp-3 max-w-prose break-words text-sm leading-relaxed text-muted-foreground">{assignment.brief}</p>}
        {requests.map(request => (
          <Link key={request.id} className={linkStyle + " block"}
            href={companyHref(slug, `inbox?${new URLSearchParams({ view: "required", item: request.inboxItem })}`)}>
            {request.title}
          </Link>
        ))}
        {!!findings.length && <ul className="divide-y divide-border border-t border-border">
          {findings.map(item => <li key={item.documentId}>
            <Link className="block break-words py-3 text-sm hover:underline" href={documentLink(item.taskIdentifier, item.documentId)}>{item.title}</Link>
          </li>)}
        </ul>}
      </section>
    );
  }
  if (handoff) {
    const stages = pipeline.data?.enabled
      ? pipeline.data.stages.filter(stage => !stage.isTerminal).sort((a, b) => a.position - b.position)
      : [];
    const title = headline || fn.name;
    const work = fn.deliverableTypes.map(type => type.label).filter(label => label !== title);
    const measures = progress.data?.measures ?? [];
    const keys = progress.data?.northStar?.measureKeys ?? [];
    const ordered = keys.flatMap(key => measures.filter(m => m.key === key));
    const tracked = (ordered.length ? ordered : measures).slice(0, 3);
    const opening = plan.excerpt && Array.from(new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(plan.excerpt))[0]?.segment.trim();
    return (
      <section aria-labelledby="kickoff-title" className="overflow-hidden rounded-xl border border-border bg-card">
        <header className="space-y-3 p-5 sm:p-7">
          <h2 className="text-balance break-words text-2xl font-semibold tracking-tight" id="kickoff-title">{title}</h2>
          {!receiving && opening && <div>
            <p className="text-xs font-medium text-muted-foreground">{t("approvedSource")}</p>
            <blockquote className="mt-1 max-w-[65ch] text-pretty break-words leading-6">{opening}</blockquote>
          </div>}
          <div className="flex flex-wrap items-center gap-5 pt-1">
            {idleTeam && lead && <Link className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90" href={companyHref(slug, `inbox?${new URLSearchParams({ team: idleTeam, item: "compose", toAgent: lead.id })}`)}>
              {t("messageLead", { name: lead.name })}
            </Link>}
            {plan.documentId && <Link className={linkStyle} href={plan.taskIdentifier ? documentLink(plan.taskIdentifier, plan.documentId) : planHref(slug, fn.slug)}>{t("readPlan")}</Link>}
          </div>
        </header>
        {stages.length > 0 && <section className="border-t border-border px-5 py-5 sm:px-7">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h3 className="font-semibold">{single?.label === title ? t("workflow") : single?.label}</h3>
            {!receiving && <span className="text-sm tabular-nums text-muted-foreground">{t("openCount", { count: pipeline.data!.openTaskCount })}</span>}
          </div>
          <ul className="grid gap-4 sm:grid-cols-2">
            {stages.map(stage => <li key={stage.id} className="min-w-0 break-words border-l-2 border-border pl-3 text-sm">
              <div className="font-medium">{stage.name}</div>
              <div className="mt-1 text-muted-foreground">{stage.ownerAgentName || t("unassigned")}</div>
            </li>)}
          </ul>
        </section>}
        <dl className="divide-y divide-border border-t border-border px-5 text-sm sm:px-7">
          {[
            { label: t("team"), values: stages.length ? [] : [...(lead ? [lead.name] : []), ...members] },
            { label: t("workTracked"), values: stages.length ? [] : work },
            { label: t("measures"), values: tracked.map(m => m.name) },
          ].filter(row => row.values.length).map(row => (
            <div key={row.label} className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr] sm:gap-5">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="min-w-0 break-words">{row.values.join(" · ")}</dd>
            </div>
          ))}
        </dl>
        {findings.length > 0 && <details className="border-t border-border px-5 py-3 sm:px-7">
          <summary className="cursor-pointer text-sm text-muted-foreground">{t("findings")} ({findings.length})</summary>
          {findings.map(item => <Link className={linkStyle + " mt-2 block"} key={item.documentId} href={documentLink(item.taskIdentifier, item.documentId)}>{item.title}</Link>)}
        </details>}
      </section>
    );
  }
  return (
    <section aria-labelledby="kickoff-title" className="rounded-xl border border-border bg-card">
      <div className="space-y-5 p-5 sm:p-7">
        <header>
          <p className="text-xs font-medium text-muted-foreground">{t(headline && !typeOnly ? "firstDelivery" : "label")}</p>
          <h2 className="mt-1 break-words text-2xl font-semibold tracking-tight" id="kickoff-title">
            {headline || t(status, { name: fn.name, lead: lead?.name ?? t("team") })}
          </h2>
          {accepted && headline && <p className="mt-2 text-sm text-muted-foreground">{t("accepted")}</p>}
          {lead && !accepted && status !== "preparing" && status !== "needsInput" && status !== "gettingStarted" && <p className="mt-1 text-sm text-muted-foreground">{t("lead", { name: lead.name })}</p>}
          {showTaskState && currentTask && (
            <p className="mt-3 text-sm">
              {(headline || status !== "preparing") && (
                <><span>{t(leadRunning ? "preparing" : "queuedFor", { lead: lead?.name ?? t("team") })}</span>{" "}</>
              )}
              {status === "preparing" && !headline && !dashboard.introductionTaskId && !plan.documentId && (
                <span className="text-muted-foreground">{t("inboxNotice")}{" "}</span>
              )}
              <Link className={linkStyle} href={companyHref(slug, `tasks/${currentTask.identifier}`)}>
                {t("viewTask")}
              </Link>
            </p>
          )}
          {dashboard.introductionTaskId && (
            <p className="mt-2 text-sm">
              {t("inboxNotice")}{" "}
              <Link className={linkStyle} href={companyHref(slug, `inbox?view=messages&item=${dashboard.introductionTaskId}`)}>
                {t("readWelcome")}
              </Link>
            </p>
          )}
          {accepted && plan.excerpt && (
            <p className="mt-3 mb-2 line-clamp-4 max-w-[68ch] break-words text-sm leading-6">{plan.excerpt}</p>
          )}
          {accepted && idleTeam && lead && plan.excerpt && !requests.length && !currentTask && (
            <Link className={linkStyle + " mr-5"} href={companyHref(slug, `inbox?${new URLSearchParams({ team: idleTeam, item: "compose", toAgent: lead.id })}`)}>
              {t("messageLead", { name: lead.name })}
            </Link>
          )}
          {plan.documentId && !planReview && (
            <Link
              className={linkStyle}
              href={plan.taskIdentifier ? documentLink(plan.taskIdentifier, plan.documentId) : planHref(slug, fn.slug)}
            >
              {t("readPlan")}
            </Link>
          )}
        </header>
        {requests.map((request) => (
          <div key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
            <span className="font-medium">{request.title}</span>
            <Link
              className={linkStyle}
              href={companyHref(slug, `inbox?${new URLSearchParams({ view: "required", item: request.inboxItem })}`)}
            >
              {t(request.verb)}
            </Link>
          </div>
        ))}
        {currentTask && !showTaskState && !(planReview && currentTask.identifier === plan.taskIdentifier) && (
          <p className="text-sm">
            {!accepted && status !== "needsInput" && <span className="block text-xs text-muted-foreground">{t("workingOn")}</span>}
            <Link className={linkStyle} href={companyHref(slug, `tasks/${currentTask.identifier}`)}>
              {accepted && currentOwner
                ? `${currentOwner} · ${currentTask.title}`
                : accepted || status === "needsInput" ? t("viewTask") : currentTask.title}
            </Link>
          </p>
        )}
        {steps.length > 0 && (
          <ol className="divide-y divide-border">
            {steps.map((step) => (
              <li key={step.key} className="flex items-baseline justify-between gap-4 py-2 text-sm">
                {step.taskIdentifier ? (
                  <Link className={linkStyle} href={companyHref(slug, `tasks/${step.taskIdentifier}`)}>
                    {step.goal}
                  </Link>
                ) : (
                  step.goal
                )}
                <span className="shrink-0 text-xs text-muted-foreground">{t(step.status)}</span>
              </li>
            ))}
          </ol>
        )}
        {findings.length > 0 && (
          <Findings>
            {accepted ? <summary className="cursor-pointer text-sm text-muted-foreground">{t("findings")} ({findings.length})</summary> : <h3 className="font-semibold">{t("findings")}</h3>}
            <ul>
              {findings.map((item) => (
                <li key={item.documentId}>
                  <Link className={linkStyle} href={documentLink(item.taskIdentifier, item.documentId)}>
                    {item.title}
                  </Link>
                </li>
              ))}
            </ul>
          </Findings>
        )}
      </div>
      {firstDelivery && (!headline || typeOnly) && firstDelivery !== headline && (
        <p className="border-t border-border px-5 py-4 text-sm sm:px-7">
          <span className="mr-3 text-muted-foreground">{t(typeOnly ? "workType" : "firstDelivery")}</span>{" "}{firstDelivery}
        </p>
      )}
    </section>
  );
}
