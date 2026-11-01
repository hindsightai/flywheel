"use client";

import { useState } from "react";
import { GraduationCap } from "lucide-react";
import { useTranslations } from "next-intl";
import type { LearningEvent } from "@hindsight-os/shared";
import { Badge, Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useLearnings } from "@/lib/api/supervision";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { companyHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

const KIND_TONE = { finding: "warning", supervisor_action: "success", system_action: "neutral", decision_answered: "outline", task_transition: "neutral", deliverable_done: "success" } as const;

/** What the company learned, by day: findings, the supervisor's acts, the rules' acts, answered decisions, case moves by a person. */
export function LearningsPage({ embedded = false }: { embedded?: boolean | undefined }) {
  const company = useCompany();
  const t = useTranslations("learnings");
  const [before, setBefore] = useState<string | null>(null);
  const [pages, setPages] = useState<LearningEvent[]>([]);
  const page = useLearnings(company.id, before);
  const items = [...pages, ...(page.data?.items ?? [])];
  const byDay = new Map<string, LearningEvent[]>();
  for (const item of items) {
    const day = item.at.slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day)!.push(item);
  }
  const Frame = embedded ? EmbeddedFrame : PageContainer;
  return (
    <Frame>
      {embedded ? null : <PageHeader title={t("title")} />}
      {page.isPending && items.length === 0 ? (
        <CardSkeleton />
      ) : page.error ? (
        <ErrorState error={page.error} onRetry={() => void page.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={GraduationCap} title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <div className="flex flex-col gap-5" data-testid="learnings">
          {[...byDay.entries()].map(([day, events]) => (
            <section key={day} className="flex flex-col gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{day}</h2>
              <ul className="flex flex-col gap-2">
                {events.map((event) => (
                  <li key={event.id} className="flex flex-col gap-1 rounded-[10px] border border-border/60 p-3 text-[13px]" data-kind={event.kind}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={KIND_TONE[event.kind]}>{t(`kind.${event.kind}`)}</Badge>
                      <span>{t(`sentence.${event.kind}`, Object.fromEntries(Object.entries(event.params).map(([k, v]) => [k, String(v)])) as Record<string, string>)}</span>
                      <span className="ml-auto text-[12px] text-muted-foreground">{formatDateTime(event.at)}</span>
                    </div>
                    {event.text ? <p className="text-foreground">{event.text}</p> : null}
                    {event.href ? (
                      <Link href={companyHref(company.slug, event.href)} className="text-[12px] text-primary underline-offset-4 hover:underline">
                        {t("open")}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {page.data?.nextBefore ? (
            <Button variant="outline" size="sm" className="self-start" onClick={() => { setPages(items); setBefore(page.data!.nextBefore); }}>
              {t("older")}
            </Button>
          ) : null}
        </div>
      )}
    </Frame>
  );
}

function EmbeddedFrame({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-6">{children}</div>;
}
