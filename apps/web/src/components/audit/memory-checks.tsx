"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { MemoryAuditResult, UnusedInputsFault } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useMemoryAudit } from "@/lib/api/memory-audit";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { companyHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDay } from "@/lib/format";

/**
 * Plan Task G1 and spec §9.1: the memory checks on the system page. Once a week the server counts the notes of a
 * skill that no lesson used for 30 days while the lesson updates were on. Each one is a fault. The page shows only
 * these, because the owner can act on them.
 *
 * A fault says in plain words what is wrong and what the person can do. Only new lessons that wait for the person's
 * answer ask the person to act. The page shows every other fault as one the server tracks, and asks for nothing.
 * When nothing is wrong, the page shows one line.
 */
export function MemoryChecks() {
  const company = useCompany();
  const t = useTranslations("memoryChecks");
  const audit = useMemoryAudit(company.id);
  const titleId = useId();

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-[15px] font-medium text-foreground">
          {t("title")}
        </h2>
        <p className="max-w-[640px] text-[13px] leading-[19px] text-muted-foreground">{t("description")}</p>
      </div>
      {audit.isPending ? (
        <CardSkeleton />
      ) : audit.error ? (
        <ErrorState error={audit.error} onRetry={() => void audit.refetch()} />
      ) : (
        <>
          <p className="text-[12px] tabular-nums text-muted-foreground" data-testid="memory-checks-when">
            {audit.data.latest
              ? t("when", { ran: formatDay(audit.data.latest.ranAt), next: audit.data.nextAt ? formatDay(audit.data.nextAt) : "" })
              : audit.data.nextAt
                ? t("firstOn", { date: formatDay(audit.data.nextAt) })
                : t("notPlanned")}
          </p>
          {audit.data.latest ? <Result result={audit.data.latest} /> : null}
        </>
      )}
    </section>
  );
}

function Result({ result }: { result: MemoryAuditResult }) {
  const t = useTranslations("memoryChecks");
  const mine = result.faults.filter((fault) => fault.owner === "person");
  const tracked = result.faults.filter((fault) => fault.owner === "system");
  if (result.faults.length === 0) return <p className="text-[14px] font-medium text-foreground">{t("none")}</p>;
  return (
    <div className="flex flex-col gap-6">
      {mine.length > 0 ? (
        <Group label={t("mine")} note={t("mineNote")}>
          {mine.map((fault) => (
            <UnusedCard key={fault.target.id} fault={fault} />
          ))}
        </Group>
      ) : null}
      {tracked.length > 0 ? (
        <Group label={t("tracked")} note={t("trackedNote")}>
          {tracked.map((fault) => (
            <UnusedCard key={fault.target.id} fault={fault} />
          ))}
        </Group>
      ) : null}
    </div>
  );
}

function Group({ label, note, children }: { label: string; note: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 id={id} className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {label}
        </h3>
        <p className="text-[13px] text-muted-foreground">{note}</p>
      </div>
      <ul className="flex flex-col gap-3">{children}</ul>
    </section>
  );
}

function FaultCard({ heading, href, badge, children }: { heading: string; href?: string | undefined; badge: string; children: React.ReactNode }) {
  return (
    <li>
      <Card>
        <CardContent className="flex flex-col gap-2 p-4 sm:p-[21px]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {href ? (
              <Link href={href} className="min-w-0 text-[14px] font-medium text-foreground underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                {heading}
              </Link>
            ) : (
              <span className="min-w-0 text-[14px] font-medium text-foreground [overflow-wrap:anywhere]">{heading}</span>
            )}
            <Badge variant="neutral">{badge}</Badge>
          </div>
          {children}
        </CardContent>
      </Card>
    </li>
  );
}

function UnusedCard({ fault }: { fault: UnusedInputsFault }) {
  const company = useCompany();
  const t = useTranslations("memoryChecks");
  const parts = (["note", "finding", "reflection", "evidence"] as const).filter((kind) => fault.counts[kind] > 0).map((kind) => t(`count.${kind}`, { count: fault.counts[kind] }));
  const href = companyHref(company.slug, `skills/studio/${fault.target.id}`);
  const cause =
    fault.cause === "waiting_for_answer"
      ? t("cause.waiting", { title: fault.task?.title ?? "" })
      : fault.triedAt
        ? t("cause.triedOn", { date: formatDay(fault.triedAt) })
        : t("cause.neverTried");
  return (
    <FaultCard heading={fault.target.name} href={href} badge={t("badge.skill")}>
      <p className="text-[13px] leading-5 text-foreground">{t("unused", { list: parts.join(", "), date: formatDay(fault.oldestAt) })}</p>
      <p className="text-[13px] leading-5 text-muted-foreground">{cause}</p>
      {fault.cause === "waiting_for_answer" && fault.task ? (
        <div className="pt-1">
          <Button size="sm" asChild>
            <Link href={companyHref(company.slug, `tasks/${fault.task.identifier}`)}>{t("answerOn", { identifier: fault.task.identifier })}</Link>
          </Button>
        </div>
      ) : null}
    </FaultCard>
  );
}
