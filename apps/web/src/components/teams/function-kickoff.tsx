"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, FunctionDashboardLifecycle } from "@hindsightai/shared";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { companyHref, planHref } from "@/components/nav-items";

export function FunctionKickoff({ fn, dashboard }: { fn: BusinessFunction; dashboard: FunctionDashboardLifecycle }) {
  const { slug } = useCompany();
  const t = useTranslations("teams.kickoff");
  const { lead, plan, firstDelivery, currentTask, steps, findings, requests } = dashboard;
  const status =
    plan.status === "preparing" && requests.length > 0 ? "needsInput" :
    plan.status === "preparing" && !currentTask && !steps.some((step) => step.status === "open") ? "gettingStarted" : plan.status;
  const documentLink = (task: string, id: string) => companyHref(slug, `tasks/${task}?document=${id}`);
  const linkStyle = "text-sm font-medium text-info-text hover:underline";
  return (
    <section aria-labelledby="kickoff-title" className="rounded-xl border border-border bg-card">
      <div className="space-y-5 p-5 sm:p-7">
        <header>
          <p className="text-xs font-medium text-muted-foreground">{t("label")}</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight" id="kickoff-title">
            {t(status, { name: fn.name, lead: lead?.name ?? t("team") })}
          </h2>
          {lead && status !== "preparing" && <p className="mt-1 text-sm text-muted-foreground">{t("lead", { name: lead.name })}</p>}
          {plan.documentId && (
            <Link
              className={linkStyle}
              href={plan.taskIdentifier ? documentLink(plan.taskIdentifier, plan.documentId) : planHref(slug, fn.slug)}
            >
              {t("readPlan")}
            </Link>
          )}
        </header>
        {currentTask && (
          <p className="text-sm">
            <span className="text-muted-foreground">{t("workingOn")} </span>
            <Link className={linkStyle} href={companyHref(slug, `tasks/${currentTask.identifier}`)}>
              {currentTask.title}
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
          <div>
            <h3 className="font-semibold">{t("findings")}</h3>
            <ul>
              {findings.map((item) => (
                <li key={item.documentId}>
                  <Link className={linkStyle} href={documentLink(item.taskIdentifier, item.documentId)}>
                    {item.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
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
      </div>
      {firstDelivery && (
        <p className="border-t border-border px-5 py-4 text-sm sm:px-7">
          <strong>{t("firstDelivery")}</strong> {firstDelivery}
        </p>
      )}
    </section>
  );
}
