"use client";

import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { StepHeading } from "./step-heading";
import type { HarnessSelection } from "./step-connect";

/**
 * What Finish does, and nothing to fill in: it hires the Chief of Staff on the harness already connected and opens her
 * conversation. P10a: no goal, project or first task is created any more, so none is shown.
 */
export function StepReview({
  company,
  selection,
  pending,
  onBack,
  onFinish,
}: {
  company: Company;
  selection: HarnessSelection;
  pending: boolean;
  onBack: () => void;
  onFinish: () => void;
}) {
  const t = useTranslations("onboarding.review");
  return (
    <section className="flex flex-col gap-8">
      <StepHeading title={t("heading")} hint={t("hint")} />
      <dl className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
        <Row label={t("company")} value={company.name} />
        <Row label={t("chief")} value={t("chiefValue")} description={t("chiefDescription")} />
        <Row label={t("runsOn")} value={selection.label} />
      </dl>
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          {t("back")}
        </Button>
        <Button variant="gradient" disabled={pending} onClick={onFinish}>
          {pending ? t("finishing") : t("finish")}
        </Button>
      </div>
    </section>
  );
}

function Row({ label, value, description }: { label: string; value: string; description?: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground sm:w-[96px] sm:shrink-0">{label}</dt>
      <dd className="text-[13px] leading-[19px] text-foreground">
        {value}
        {description ? <span className="mt-0.5 block text-[12px] leading-[17px] text-muted-foreground">{description}</span> : null}
      </dd>
    </div>
  );
}
