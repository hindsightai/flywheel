"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { SetupChange } from "@hindsight-os/shared";
import { SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useSetupChanges } from "@/lib/api/setup-changes";
import { useCompany } from "@/components/company-context";
import { companyHref } from "@/components/nav-items";
import { formatDay } from "@/lib/format";

/**
 * The changes to the team's setup that the lead made after a note or a rule of the person, on the Rules page of
 * Team settings. Each row shows what the lead changed, the lead's task by its title, the kind of the reason, the
 * person's words and the dates. The panel shows nothing until the lead closed one with a resolution.
 */
export function SetupChanges({ teamId }: { teamId: string }) {
  const company = useCompany();
  const t = useTranslations("teams.setupChanges");
  const errorMessage = useApiErrorMessage();
  const list = useSetupChanges(company.id, teamId);
  const titleId = useId();
  if (list.error) {
    return (
      <section data-testid="setup-changes" aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
        <SectionLabel id={titleId}>{t("title")}</SectionLabel>
        <p role="alert" className="text-[13px] text-danger-text">
          {t("loadFailed", { reason: errorMessage(list.error) })}
        </p>
      </section>
    );
  }
  const items = list.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section data-testid="setup-changes" aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <SectionLabel id={titleId} count={items.length}>
        {t("title")}
      </SectionLabel>
      <p className="max-w-[65ch] text-[13px] text-muted-foreground">{t("note")}</p>
      <ul aria-labelledby={titleId} className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
        {items.map((item) => (
          <ChangeRow key={item.id} item={item} />
        ))}
      </ul>
    </section>
  );
}

function ChangeRow({ item }: { item: SetupChange }) {
  const company = useCompany();
  const t = useTranslations("teams.setupChanges");
  const done = t("doneOn", { date: formatDay(item.doneAt) });
  // "Said it" belongs only to a row whose note the server could read.
  const dates = item.quote && item.personName && item.saidAt ? `${t("saidBy", { name: item.personName, date: formatDay(item.saidAt) })} ${done}` : done;
  return (
    <li className="flex flex-col gap-2 px-4 py-4 sm:px-5" data-testid="setup-change">
      <p className="min-w-0 text-[15px] leading-6 text-foreground break-words">{item.change}</p>
      <Link href={companyHref(company.slug, `tasks/${item.identifier}`)} className="self-start text-[13px] text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground hover:underline">
        {item.title}
      </Link>
      <p className="text-[12px] text-muted-foreground">{t(`kind.${item.kind}`)}</p>
      {item.quote ? (
        item.link ? (
          <Link href={companyHref(company.slug, `tasks/${item.link.identifier}`)} className="self-start text-[13px] italic text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground hover:underline">
            {t("quote", { quote: item.quote })}
          </Link>
        ) : (
          <p className="text-[13px] italic text-muted-foreground [overflow-wrap:anywhere]">{t("quote", { quote: item.quote })}</p>
        )
      ) : null}
      <p className="text-[12px] tabular-nums text-muted-foreground">{dates}</p>
    </li>
  );
}
