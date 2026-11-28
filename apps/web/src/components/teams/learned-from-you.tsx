"use client";

import { useTranslations } from "next-intl";
import type { LearnedRule } from "@hindsight-os/shared";
import { Button, SectionLabel } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useLearnedRules, useRepeatRate, useRestoreRule } from "@/lib/api/rules";
import { useCompany } from "@/components/company-context";

/** The repeat rate covers this many days, and shows only from this many notes. */
const RATE_DAYS = 30;
const RATE_MIN_NOTES = 5;

/**
 * What the list of rules does not show about the rules from the person's notes, on the Rules page of Team settings.
 *
 * One line says how many of the person's notes in the last 30 days repeated a rule the team already had. The line
 * shows from 5 notes. Removed lists the rules the person removed in the last 30 days, and Restore brings one back.
 * An active rule is in the list of rules, with the note it came from. The panel shows nothing when it has no line
 * and no removed rule.
 */
export function LearnedFromYou({ teamId }: { teamId: string }) {
  const company = useCompany();
  const t = useTranslations("teams.learnedFromYou");
  const errorMessage = useApiErrorMessage();
  const learned = useLearnedRules(company.id, teamId);
  const rate = useRepeatRate(company.id, teamId, RATE_DAYS).data;
  if (learned.error) {
    return (
      <section data-testid="learned-from-you" aria-labelledby="learned-from-you-title" className="flex min-w-0 flex-col gap-3">
        <SectionLabel id="learned-from-you-title">{t("title")}</SectionLabel>
        <p role="alert" className="text-[13px] text-danger-text">
          {t("loadFailed", { reason: errorMessage(learned.error) })}
        </p>
      </section>
    );
  }
  const removed = learned.data?.removed ?? [];
  const rateShown = rate !== undefined && rate.notes >= RATE_MIN_NOTES;
  if (!learned.data || (removed.length === 0 && !rateShown)) return null;

  return (
    <section data-testid="learned-from-you" aria-labelledby="learned-from-you-title" className="flex min-w-0 flex-col gap-3">
      <SectionLabel id="learned-from-you-title">{t("title")}</SectionLabel>
      {rateShown ? (
        <p data-testid="repeat-rate" className="text-[13px] text-muted-foreground">
          {t("repeatRate", { repeated: rate.repeated, notes: rate.notes, days: rate.days })}
        </p>
      ) : null}
      {removed.length > 0 ? (
        <div data-testid="learned-removed" className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold text-foreground">{t("removedTitle")}</h3>
          <p className="text-[12px] text-muted-foreground">{t("removedNote")}</p>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
            {removed.map((entry) => (
              <RemovedRow key={entry.key} entry={entry} />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** One removed rule, with Restore. Restore names the rule by its key. */
function RemovedRow({ entry }: { entry: LearnedRule }) {
  const company = useCompany();
  const t = useTranslations("teams.learnedFromYou");
  const restore = useRestoreRule(company.id);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{entry.rule.text}</p>
      <Button size="sm" variant="outline" onClick={() => restore.mutate(entry.key)} disabled={restore.isPending} aria-label={t("restoreLabel", { rule: entry.rule.text })}>
        {t("restore")}
      </Button>
    </li>
  );
}
