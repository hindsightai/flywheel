"use client";

import { useTranslations } from "next-intl";
import type { Assumption, Finding } from "@hindsight-os/shared";
import { Badge, Card, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useTasksByIds } from "@/lib/api/tasks";
import { formatDate } from "@/lib/format";

export interface FindingsCardProps {
  /** What the company has established, newest first, as the Chief's one read carries it. */
  findings: readonly Finding[];
  /** What it is acting on without knowing it, with the task that will settle each one. */
  assumptions: readonly Assumption[];
  companyId: string;
  /** The company slug, so a test task links to the task page it lives on. */
  slug: string;
}

/**
 * P10b: the evidence, in the conversation, before the numbers.
 *
 * The Boss reads what she found — each fact with where she read it and when — and then what she has not been able
 * to establish, each with the task that will settle it. This card is the answer to the thing three live walks
 * found: a board of plausible numbers with no provenance.
 *
 * A fact with no source URL shows no link: it came from somewhere that is not a page (the Boss's own words in a
 * meeting, a document in the company), and inventing a link for it would be worse than having none.
 */
export function FindingsCard({ findings, assumptions, companyId, slug }: FindingsCardProps) {
  const t = useTranslations("chief.findings");
  const open = assumptions.filter((assumption) => assumption.status === "open");
  const testTaskIds = [...new Set(open.map((assumption) => assumption.testTaskId).filter((id): id is string => id !== null))];
  const tasks = useTasksByIds(companyId, testTaskIds);
  const testTask = (taskId: string | null) => (taskId === null ? null : (tasks.find((task) => task.data?.id === taskId)?.data ?? null));

  return (
    <Card aria-labelledby="findings-card" data-testid="findings-card" className="flex flex-col gap-3 p-[17px]">
      <SectionLabel id="findings-card" count={findings.length > 0 ? findings.length : undefined}>
        {t("heading")}
      </SectionLabel>
      {findings.length > 0 ? (
        <ul aria-label={t("facts")} className="flex flex-col divide-y divide-border/40">
          {findings.map((finding) => (
            <li key={finding.id} data-testid="finding" className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
              <p className="text-[13px] leading-[19px] text-foreground">{finding.statement}</p>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
                {finding.sourceUrl ? (
                  <a href={finding.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
                    {t("source")}
                  </a>
                ) : null}
                {/* When it was read, as a day: a fact read on the 24th is evidence about the 24th, not about 12:00Z. */}
                <span className="tabular-nums">{t("read", { date: formatDate(finding.retrievedAt.slice(0, 10)) })}</span>
                <span>{t("appliesTo", { subject: finding.appliesTo })}</span>
                {finding.supersededById ? (
                  <Badge variant="warning" data-testid="finding-replaced">
                    {t("replaced")}
                  </Badge>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {open.length > 0 ? (
        <div className="flex flex-col gap-2">
          <SectionLabel id="findings-assumptions" as="h3" count={open.length}>
            {t("stillToProve")}
          </SectionLabel>
          <ul aria-label={t("assumptions")} className="flex flex-col divide-y divide-border/40">
            {open.map((assumption) => {
              const task = testTask(assumption.testTaskId);
              return (
                <li key={assumption.id} data-testid="assumption" className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                  <p className="text-[13px] leading-[19px] text-foreground">{assumption.statement}</p>
                  {task ? (
                    <Link href={`/c/${slug}/tasks/${task.identifier}`} className="w-fit text-[12px] leading-[17px] text-muted-foreground underline underline-offset-2 hover:text-foreground">
                      {t("test", { identifier: task.identifier, title: task.title })}
                    </Link>
                  ) : assumption.testTaskId === null ? (
                    <span className="text-[12px] leading-[17px] text-muted-foreground">{t("noTest")}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
